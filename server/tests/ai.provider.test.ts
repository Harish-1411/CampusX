import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env';
import { __setAiProviderForTests, buildProvider, getAiProvider, getAiStatus, type AiProvider, type AiProviderError } from '../src/modules/ai/provider';

/**
 * The adapters are tested against a local HTTP server that speaks the providers' REAL wire formats
 * (request shape, SSE framing, status codes, headers). No network and no real API key is involved.
 */
type Handler = (req: http.IncomingMessage, body: any, res: http.ServerResponse) => void;
let server: http.Server;
let base = '';
let handler: Handler = () => {};
let hits: { url: string; headers: http.IncomingHttpHeaders; body: any }[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body: any = null;
      try { body = JSON.parse(Buffer.concat(chunks).toString() || 'null'); } catch { /* ignore */ }
      hits.push({ url: req.url ?? '', headers: req.headers, body });
      handler(req, body, res);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => { server.closeAllConnections?.(); server.close(() => r()); }));
beforeEach(() => { hits = []; handler = () => {}; });

const cfg = (o: Record<string, unknown> = {}) => ({ apiKey: 'test-key-123456', baseUrl: base, model: 'm-1', timeoutMs: 2_000, streamIdleMs: 2_000, maxRetries: 2, retryBaseMs: 2, ...o });
const json = (res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
const sse = (res: http.ServerResponse, frames: string[]) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); for (const f of frames) res.write(f); res.end(); };
const req = { system: 'be helpful', messages: [{ role: 'user' as const, content: 'hi' }], maxTokens: 100 };
const err = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as AiProviderError; } throw new Error('expected rejection'); };

describe('Anthropic adapter', () => {
  const make = (o = {}) => buildProvider('anthropic', cfg(o));

  it('sends the documented request and parses text + usage', async () => {
    handler = (_r, _b, res) => json(res, 200, { model: 'claude-x', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hello ' }, { type: 'text', text: 'world' }], usage: { input_tokens: 12, output_tokens: 5 } });
    const out = await make().complete({ ...req, temperature: 0.3, messages: [{ role: 'user', content: 'a' }, { role: 'user', content: 'b' }] });
    expect(out).toMatchObject({ text: 'Hello world', model: 'claude-x', finishReason: 'stop', usage: { inputTokens: 12, outputTokens: 5 } });
    const h = hits[0]!;
    expect(h.url).toBe('/v1/messages');
    expect(h.headers['x-api-key']).toBe('test-key-123456');
    expect(h.headers['anthropic-version']).toBe('2023-06-01');
    expect(h.body).toMatchObject({ model: 'm-1', max_tokens: 100, system: 'be helpful', temperature: 0.3 });
    expect(h.body.messages).toEqual([{ role: 'user', content: 'a\n\nb' }]); // consecutive same-role turns are merged
    expect(h.body.stream).toBeUndefined();
  });

  it('honours a per-request model override and maps max_tokens to finishReason=length', async () => {
    handler = (_r, _b, res) => json(res, 200, { content: [{ type: 'text', text: '{"a":' }], stop_reason: 'max_tokens', usage: { input_tokens: 1, output_tokens: 1 } });
    const out = await make().complete({ ...req, model: 'heavy-9' });
    expect(hits[0]!.body.model).toBe('heavy-9');
    expect(out.finishReason).toBe('length');
  });

  it('streams text deltas and reads input/output usage from message_start / message_delta', async () => {
    handler = (_r, _b, res) => sse(res, [
      'event: message_start\ndata: {"type":"message_start","message":{"model":"claude-s","usage":{"input_tokens":21,"output_tokens":1}}}\n\n',
      'event: ping\ndata: {"type":"ping"}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hel"}}\n\n',
      'event: content_block_delta\r\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"lo"}}\r\n\r\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":9}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ]);
    const pieces: string[] = [];
    const out = await make().stream(req, (t) => pieces.push(t));
    expect(pieces).toEqual(['Hel', 'lo']);
    expect(out).toMatchObject({ text: 'Hello', model: 'claude-s', finishReason: 'stop', usage: { inputTokens: 21, outputTokens: 9 } });
    expect(hits[0]!.body.stream).toBe(true);
  });

  it('copes with SSE frames split across network chunks', async () => {
    handler = (_r, _b, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const frame = 'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"split"}}\n\n';
      res.write(frame.slice(0, 30)); setTimeout(() => { res.write(frame.slice(30)); res.end(); }, 20);
    };
    const pieces: string[] = [];
    const out = await make().stream(req, (t) => pieces.push(t));
    expect(pieces).toEqual(['split']);
    expect(out.usage.estimated).toBe(true); // no usage frames: falls back to an estimate and says so
  });

  it('retries 429 (honouring Retry-After) and then succeeds', async () => {
    let n = 0;
    handler = (_r, _b, res) => (++n === 1 ? json(res, 429, { error: { message: 'slow down' } }, { 'retry-after': '0' }) : json(res, 200, { content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } }));
    expect((await make().complete(req)).text).toBe('ok');
    expect(hits).toHaveLength(2);
  });

  it('gives up after maxRetries on 5xx with a friendly, secret-free error', async () => {
    handler = (_r, _b, res) => json(res, 503, { error: { message: 'overloaded, key sk-ant-abc' } });
    const e = await err(make().complete(req));
    expect(e).toMatchObject({ status: 502, code: 'AI_PROVIDER_UNAVAILABLE' });
    expect(e.message).not.toMatch(/sk-ant|test-key/);
    expect(hits).toHaveLength(3);
  });

  it('reports a persistent 429 as AI_PROVIDER_RATE_LIMITED', async () => {
    handler = (_r, _b, res) => json(res, 429, {});
    expect(await err(make({ maxRetries: 1 }).complete(req))).toMatchObject({ status: 429, code: 'AI_PROVIDER_RATE_LIMITED' });
    expect(hits).toHaveLength(2);
  });

  it('does not retry auth failures and never leaks the key', async () => {
    handler = (_r, _b, res) => json(res, 401, { error: { message: 'invalid x-api-key test-key-123456' } });
    const e = await err(make().complete(req));
    expect(e).toMatchObject({ status: 502, code: 'AI_PROVIDER_AUTH' });
    expect(JSON.stringify(e)).not.toContain('test-key');
    expect(hits).toHaveLength(1);
  });

  it('does not retry a rejected request (400) and explains a bad model name on 404', async () => {
    handler = (_r, _b, res) => json(res, 404, { error: { message: 'model: nope' } });
    const e = await err(make().complete(req));
    expect(e.code).toBe('AI_PROVIDER_REJECTED');
    expect(e.message).toMatch(/AI_MODEL/);
    expect(hits).toHaveLength(1);
  });

  it('times out hung providers with AI_TIMEOUT and does not retry the hang', async () => {
    handler = () => { /* never answers */ };
    const t0 = Date.now();
    expect(await err(make({ timeoutMs: 120 }).complete(req))).toMatchObject({ status: 504, code: 'AI_TIMEOUT' });
    expect(Date.now() - t0).toBeLessThan(1_500);
    expect(hits).toHaveLength(1);
  });

  it('aborts a stream that goes silent (idle timeout)', async () => {
    handler = (_r, _b, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"a"}}\n\n'); };
    const pieces: string[] = [];
    expect(await err(make({ streamIdleMs: 120 }).stream(req, (t) => pieces.push(t)))).toMatchObject({ code: 'AI_TIMEOUT' });
    expect(pieces).toEqual(['a']);
  });

  it('stops when the caller aborts', async () => {
    handler = () => { /* hang */ };
    const ac = new AbortController();
    const p = err(make().complete({ ...req, signal: ac.signal }));
    setTimeout(() => ac.abort(), 50);
    expect(await p).toMatchObject({ code: 'AI_ABORTED' });
  });

  it('turns an in-stream overloaded error into AI_PROVIDER_UNAVAILABLE', async () => {
    handler = (_r, _b, res) => sse(res, ['event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n']);
    expect(await err(make().stream(req, () => {}))).toMatchObject({ code: 'AI_PROVIDER_UNAVAILABLE' });
  });

  it('rejects an empty answer as AI_BAD_RESPONSE', async () => {
    handler = (_r, _b, res) => json(res, 200, { content: [], usage: { input_tokens: 1, output_tokens: 0 } });
    expect(await err(make().complete(req))).toMatchObject({ code: 'AI_BAD_RESPONSE' });
  });

  it('rejects a non-JSON body as AI_BAD_RESPONSE', async () => {
    handler = (_r, _b, res) => { res.writeHead(200); res.end('<html>proxy error</html>'); };
    expect(await err(make().complete(req))).toMatchObject({ code: 'AI_BAD_RESPONSE' });
  });

  it('reports connection failures as unavailable', async () => {
    const dead = buildProvider('anthropic', cfg({ baseUrl: 'http://127.0.0.1:1', maxRetries: 1 }));
    expect(await err(dead.complete(req))).toMatchObject({ code: 'AI_PROVIDER_UNAVAILABLE' });
  });
});

describe('OpenAI and OpenAI-compatible adapters', () => {
  const chat = (text: string, usage: unknown = { prompt_tokens: 7, completion_tokens: 3 }) => ({ model: 'gpt-x', choices: [{ message: { content: text }, finish_reason: 'stop' }], usage });

  it('official OpenAI: bearer auth, max_completion_tokens, JSON mode, no custom temperature', async () => {
    handler = (_r, _b, res) => json(res, 200, chat('{"ok":true}'));
    const p = buildProvider('openai', cfg({ baseUrl: `${base}/v1` }));
    const out = await p.complete({ ...req, jsonMode: true, temperature: 0.2 });
    expect(out).toMatchObject({ text: '{"ok":true}', usage: { inputTokens: 7, outputTokens: 3 }, finishReason: 'stop' });
    const h = hits[0]!;
    expect(h.url).toBe('/v1/chat/completions');
    expect(h.headers.authorization).toBe('Bearer test-key-123456');
    expect(h.body.max_completion_tokens).toBe(100);
    expect(h.body.max_tokens).toBeUndefined();
    expect(h.body.temperature).toBeUndefined();
    expect(h.body.response_format).toEqual({ type: 'json_object' });
    expect(h.body.messages[0]).toEqual({ role: 'system', content: 'be helpful' });
  });

  it('compatible servers: max_tokens + temperature, and no OpenAI-only parameters', async () => {
    handler = (_r, _b, res) => json(res, 200, chat('hi'));
    const p = buildProvider('openai_compatible', cfg());
    await p.complete({ ...req, jsonMode: true, temperature: 0.2 });
    const b = hits[0]!.body;
    expect(b.max_tokens).toBe(100); expect(b.max_completion_tokens).toBeUndefined();
    expect(b.temperature).toBe(0.2); expect(b.response_format).toBeUndefined();
    expect(p.id).toBe('openai_compatible');
  });

  it('streams deltas, ends at [DONE] and reads the final usage chunk', async () => {
    handler = (_r, _b, res) => sse(res, [
      'data: {"model":"gpt-s","choices":[{"delta":{"role":"assistant","content":""}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n', 'data: {"choices":[{"delta":{"content":" there"},"finish_reason":"stop"}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":4,"completion_tokens":2}}\n\n', 'data: [DONE]\n\n',
    ]);
    const pieces: string[] = [];
    const out = await buildProvider('openai', cfg()).stream(req, (t) => pieces.push(t));
    expect(pieces).toEqual(['Hi', ' there']);
    expect(out).toMatchObject({ text: 'Hi there', model: 'gpt-s', finishReason: 'stop', usage: { inputTokens: 4, outputTokens: 2 } });
    expect(hits[0]!.body.stream_options).toEqual({ include_usage: true });
  });

  it('estimates usage (and flags it) when a compatible server sends none', async () => {
    handler = (_r, _b, res) => sse(res, ['data: {"choices":[{"delta":{"content":"abcdefgh"}}]}\n\n', 'data: [DONE]\n\n']);
    const out = await buildProvider('openai_compatible', cfg()).stream(req, () => {});
    expect(out.usage.estimated).toBe(true);
    expect(out.usage.outputTokens).toBe(2);
    expect(hits[0]!.body.stream_options).toBeUndefined();
  });

  it('maps content-filter / empty answers and HTTP errors the same way as Anthropic', async () => {
    const p = buildProvider('openai', cfg());
    handler = (_r, _b, res) => json(res, 200, { choices: [{ message: { content: null }, finish_reason: 'content_filter' }] });
    expect(await err(p.complete(req))).toMatchObject({ code: 'AI_BAD_RESPONSE', message: expect.stringMatching(/declined/) });
    handler = (_r, _b, res) => json(res, 401, {});
    expect(await err(p.complete(req))).toMatchObject({ code: 'AI_PROVIDER_AUTH' });
    handler = (_r, _b, res) => json(res, 400, { error: { message: "This model's maximum context length is 8192 tokens" } });
    expect((await err(p.complete(req))).message).toMatch(/too large/);
  });
});

describe('configuration', () => {
  it('reports "not configured" with the NAMES of the missing variables, never secrets', () => {
    __setAiProviderForTests(null);
    const s = getAiStatus();
    expect(s.configured).toBe(false);
    expect(s.missing).toEqual(expect.arrayContaining(['AI_PROVIDER', 'AI_API_KEY']));
    expect(s.message).toMatch(/not configured/i);
    expect(s.provider).toBeNull();
    expect(() => getAiProvider()).toThrowError(expect.objectContaining({ status: 503, code: 'AI_NOT_CONFIGURED' }));
  });

  it('only allows swapping the provider when NODE_ENV=test', () => {
    const fake = { id: 'f', defaultModel: 'f', complete: async () => ({}) as any, stream: async () => ({}) as any } as AiProvider;
    (env as any).isTest = false;
    try { expect(() => __setAiProviderForTests(fake)).toThrow(/only available/); } finally { (env as any).isTest = true; }
    __setAiProviderForTests(fake);
    expect(getAiStatus()).toMatchObject({ configured: true, provider: 'f' });
    __setAiProviderForTests(null);
  });
});
