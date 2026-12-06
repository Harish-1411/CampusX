import type { PageMeta, User } from '@/types/api';

const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api/v1';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: any) {
    super(message);
  }
}

interface Session { accessToken: string; expiresIn: number; user: User }

let accessToken: string | null = null;
let refreshInFlight: Promise<Session | null> | null = null;
let onSessionLost: (() => void) | null = null;

export const setAccessToken = (t: string | null) => { accessToken = t; };
export const getAccessToken = () => accessToken;
export const setSessionLostHandler = (fn: (() => void) | null) => { onSessionLost = fn; };


export function buildUrl(
  path: string,
  query?: Record<string, unknown>
) {
  const normalizedBase = BASE.replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/')
    ? path
    : `/${path}`;

  const url = new URL(
    `${normalizedBase}${normalizedPath}`,
    window.location.origin
  );

  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== '' && v !== null) {
      url.searchParams.set(k, String(v));
    }
  }

  // Preserve the complete API URL, including Render domain
  return url.toString();
}


async function send(path: string, init: { method: string; body?: unknown; query?: Record<string, unknown> }) {
  return fetch(buildUrl(path, init.query), {
    method: init.method,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-CampusX-Client': 'web',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

/** Single-flight refresh so parallel 401s share one rotation of the refresh cookie. */
export function refreshSession(): Promise<Session | null> {
  refreshInFlight ??= (async () => {
    try {
      const res = await send('/auth/refresh', { method: 'POST' });
      if (!res.ok) return null;
      const json = await res.json();
      accessToken = json.data.accessToken;
      return json.data as Session;
    } catch {
      return null;
    } finally {
      setTimeout(() => { refreshInFlight = null; }, 0);
    }
  })();
  return refreshInFlight;
}

export async function api<T = unknown>(
  path: string,
  opts: { method?: string; body?: unknown; query?: Record<string, unknown>; retry?: boolean } = {},
): Promise<{ data: T; meta?: PageMeta; summary?: Record<string, number>; /** The complete response body, for endpoints that add top-level fields next to `data`. */ raw?: any }> {
  const method = opts.method ?? 'GET';
  let res = await send(path, { method, body: opts.body, query: opts.query });

  if (res.status === 401 && opts.retry !== false && !path.startsWith('/auth/')) {
    const session = await refreshSession();
    if (session) res = await send(path, { method, body: opts.body, query: opts.query });
    else { accessToken = null; onSessionLost?.(); }
  }

  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const err = json?.error;
    throw new ApiError(res.status, err?.code ?? 'UNKNOWN', err?.message ?? 'Request failed', err?.details);
  }
  return { data: json.data as T, meta: json.meta, summary: json.summary, raw: json };
}

export const errorMessage = (e: unknown) =>
  e instanceof ApiError
    ? Array.isArray(e.details) && e.details.length ? `${e.message}: ${e.details.map((d: { message: string }) => d.message).join('; ')}` : e.message
    : 'Something went wrong. Please try again.';

/** Authenticated file download (CSV/PDF). Plain links cannot carry the Bearer token, so the file is fetched and saved from memory. */
export async function apiDownload(path: string, query?: Record<string, unknown>): Promise<{ blob: Blob; filename: string; headers: Headers }> {
  const run = () => fetch(buildUrl(path, query), { credentials: 'include', headers: { 'X-CampusX-Client': 'web', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) } });
  let res = await run();
  if (res.status === 401) { const s = await refreshSession(); if (s) res = await run(); else { accessToken = null; onSessionLost?.(); } }
  if (!res.ok) {
    const json = await res.json().catch(() => null);
    throw new ApiError(res.status, json?.error?.code ?? 'UNKNOWN', json?.error?.message ?? 'Download failed', json?.error?.details);
  }
  const m = /filename="?([^";]+)"?/i.exec(res.headers.get('Content-Disposition') ?? '');
  return { blob: await res.blob(), filename: m?.[1] ?? 'download', headers: res.headers };
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Raw-binary upload (the chat API takes the file as the request body; the name travels in X-File-Name). */
export async function apiUpload<T>(path: string, file: File): Promise<T> {
  const run = () => fetch(buildUrl(path), {
    method: 'POST', credentials: 'include', body: file,
    headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name), 'X-CampusX-Client': 'web', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
  });
  let res = await run();
  if (res.status === 401) { const s = await refreshSession(); if (s) res = await run(); else { accessToken = null; onSessionLost?.(); } }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, json?.error?.code ?? 'UNKNOWN', json?.error?.message ?? 'Upload failed', json?.error?.details);
  return json.data as T;
}
