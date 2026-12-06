import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { API, PASSWORD } from './helpers';

describe('rate limiting', () => {
  it('throttles repeated login attempts with HTTP 429 and a standard error body', async () => {
    const limited = createApp({ rateLimitEnabled: true, rateLimits: { login: { windowMs: 60_000, max: 3 } } });
    const statuses: number[] = [];
    let last: request.Response | undefined;
    for (let i = 0; i < 5; i++) {
      last = await request(limited).post(`${API}/auth/login`).send({ email: 'nobody@test.example', password: PASSWORD });
      statuses.push(last.status);
    }
    expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
    expect(statuses.slice(3)).toEqual([429, 429]);
    expect(last!.body.error.code).toBe('RATE_LIMITED');
  });

  it('throttles the sensitive endpoints (bootstrap / forgot-password)', async () => {
    const limited = createApp({ rateLimitEnabled: true, rateLimits: { sensitive: { windowMs: 60_000, max: 2 } } });
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await request(limited).post(`${API}/auth/forgot-password`).send({ email: 'x@test.example' })).status);
    expect(codes).toEqual([202, 202, 429, 429]);
  });
});

describe('transport hardening', () => {
  const app = createApp({ rateLimitEnabled: false });

  it('rejects browsers from origins that are not on the allow-list', async () => {
    const bad = await request(app).get(`${API}/health`).set('Origin', 'https://evil.example');
    expect(bad.status).toBe(403);
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
    const good = await request(app).get(`${API}/health`).set('Origin', 'http://localhost:5173');
    expect(good.status).toBe(200);
    expect(good.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(good.headers['access-control-allow-credentials']).toBe('true');
  });

  it('limits body size and returns JSON 404s for unknown routes', async () => {
    const big = await request(app).post(`${API}/auth/login`).send({ email: 'a@b.example', password: 'x'.repeat(200_000) });
    expect(big.status).toBe(413);
    const missing = await request(app).get(`${API}/nope`);
    expect(missing.status).toBe(404);
    expect(missing.body.success).toBe(false);
  });
});
