import { aiErrors, AiProviderError } from './types';

export interface HttpOptions {
  url: string;
  headers: Record<string, string>;
  body: unknown;
  timeoutMs: number;
  maxRetries: number;
  retryBaseMs: number;
  signal?: AbortSignal;
}

const RETRYABLE = new Set([408, 409, 425, 429, 500, 502, 503, 504, 529]);
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(aiErrors.aborted());
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(aiErrors.aborted()); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

/** Pulls a short human message out of a provider error body, for server logs only (never sent to students). */
async function errorDetail(res: Response): Promise<string> {
  try {
    const text = (await res.text()).slice(0, 500);
    try { const j = JSON.parse(text); return String(j?.error?.message ?? j?.message ?? text).slice(0, 200); } catch { return text.slice(0, 200); }
  } catch { return ''; }
}

export function mapHttpError(status: number, retryAfterMs?: number, detail = ''): AiProviderError {
  if (status === 401 || status === 403) return aiErrors.auth();
  if (status === 429) return aiErrors.rateLimited(retryAfterMs);
  if (status === 408) return aiErrors.timeout();
  if (status >= 500 || status === 529) return aiErrors.unavailable();
  // 400/404/413/422 and friends: the provider refused THIS request (bad model name, prompt too long, ...). Not retryable.
  if (status === 413 || /too long|context|maximum.*tokens/i.test(detail)) return aiErrors.rejected('the request was too large for the model');
  if (status === 404) return aiErrors.rejected('model or endpoint not found; check AI_MODEL and AI_BASE_URL');
  return aiErrors.rejected();
}

export interface OpenedResponse {
  res: Response;
  /** Aborts the in-flight request (used by the stream reader). */
  controller: AbortController;
  /** Clears the connect timer and the caller's abort listener. Call when finished reading. */
  done(): void;
  /** True if our own timer (not the caller) aborted the request. */
  timedOut(): boolean;
}

/**
 * POSTs JSON to a provider with a hard timeout (covering connect + headers; and the body when `bodyInTimeout`),
 * bounded exponential-backoff retries for transient failures, and Retry-After support.
 * The timeout is NOT retried: retrying a 60 s hang would double the wait for the student.
 */
export async function postWithRetry(opts: HttpOptions, bodyInTimeout: boolean): Promise<OpenedResponse> {
  let attempt = 0;
  for (;;) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, opts.timeoutMs);
    const onCallerAbort = () => controller.abort();
    if (opts.signal?.aborted) { clearTimeout(timer); throw aiErrors.aborted(); }
    opts.signal?.addEventListener('abort', onCallerAbort, { once: true });
    const cleanup = () => { clearTimeout(timer); opts.signal?.removeEventListener('abort', onCallerAbort); };

    try {
      const res = await fetch(opts.url, { method: 'POST', headers: { 'content-type': 'application/json', ...opts.headers }, body: JSON.stringify(opts.body), signal: controller.signal });
      if (res.ok) {
        if (!bodyInTimeout) clearTimeout(timer); // streaming: idle timeout takes over from here
        return { res, controller, timedOut: () => timedOut, done: cleanup };
      }
      const retryAfterHeader = Number(res.headers.get('retry-after'));
      const retryAfterMs = Number.isFinite(retryAfterHeader) && retryAfterHeader > 0 ? Math.min(retryAfterHeader * 1000, 10_000) : undefined;
      const detail = await errorDetail(res);
      cleanup();
      if (RETRYABLE.has(res.status) && attempt < opts.maxRetries) {
        attempt += 1;
        await sleep(retryAfterMs ?? Math.min(opts.retryBaseMs * 2 ** (attempt - 1), 8_000), opts.signal);
        continue;
      }
      console.warn(`[ai] provider HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
      throw mapHttpError(res.status, retryAfterMs, detail);
    } catch (err) {
      cleanup();
      if (err instanceof AiProviderError) throw err;
      if (opts.signal?.aborted) throw aiErrors.aborted();
      if (timedOut) throw aiErrors.timeout();
      // Network-level failure (DNS, connection refused, reset).
      if (attempt < opts.maxRetries) {
        attempt += 1;
        await sleep(Math.min(opts.retryBaseMs * 2 ** (attempt - 1), 8_000), opts.signal);
        continue;
      }
      console.warn(`[ai] provider network error: ${(err as Error).message}`);
      throw aiErrors.unavailable();
    }
  }
}

export interface SseEvent { event: string | null; data: string }

/**
 * Parses a Server-Sent Events body. Aborts with AI_TIMEOUT if the provider goes silent for `idleMs`
 * (a stalled stream would otherwise hold the student's request open forever).
 */
export async function* readSse(opened: OpenedResponse, idleMs: number, signal?: AbortSignal): AsyncGenerator<SseEvent> {
  const body = opened.res.body;
  if (!body) throw aiErrors.badResponse();
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  try {
    for (;;) {
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      let idled = false;
      const idle = new Promise<never>((_, reject) => { idleTimer = setTimeout(() => { idled = true; opened.controller.abort(); reject(aiErrors.timeout()); }, idleMs); });
      idle.catch(() => {}); // the race below may settle first; avoid an unhandled rejection
      let chunk: Awaited<ReturnType<typeof reader.read>>;
      try { chunk = await Promise.race([reader.read(), idle]); }
      catch (err) {
        if (idled) throw aiErrors.timeout(); // our own idle timer aborted the read
        if (err instanceof AiProviderError) throw err;
        if (signal?.aborted) throw aiErrors.aborted();
        throw aiErrors.unavailable();
      } finally { clearTimeout(idleTimer); }
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let m: RegExpExecArray | null;
      while ((m = /\r?\n\r?\n/.exec(buffer))) {
        const raw = buffer.slice(0, m.index);
        buffer = buffer.slice(m.index + m[0].length);
        const ev = parseBlock(raw);
        if (ev) yield ev;
      }
    }
    const tail = parseBlock(buffer);
    if (tail) yield tail;
  } finally {
    try { await reader.cancel(); } catch { /* already closed */ }
    opened.done();
  }
}

function parseBlock(raw: string): SseEvent | null {
  let event: string | null = null;
  const data: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;
    const i = line.indexOf(':');
    const field = i === -1 ? line : line.slice(0, i);
    const value = i === -1 ? '' : line.slice(i + 1).replace(/^ /, '');
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
  }
  return data.length ? { event, data: data.join('\n') } : null;
}
