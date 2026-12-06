import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env';
import { AIUsageCounter, AIUsageLog } from '../src/models';
import { reserveRequest, utcDay } from '../src/modules/ai/guard';
import { aiErrors, defaults, GET, installFakeAi, makeStudent, makeTenant, POST, removeFakeAi, settleJobs, studentWithResume, analyzeResume } from './ai.helpers';

let fake: ReturnType<typeof installFakeAi>;
const saved = { req: env.AI_DAILY_REQUEST_LIMIT, tok: env.AI_DAILY_TOKEN_LIMIT };
beforeEach(() => { fake = installFakeAi(); });
afterEach(async () => { removeFakeAi(); await settleJobs(); (env as any).AI_DAILY_REQUEST_LIMIT = saved.req; (env as any).AI_DAILY_TOKEN_LIMIT = saved.tok; });
const chat = (token: string, message = 'Hello') => POST(token, '/ai/chat', { message });

describe('usage tracking', () => {
  it('logs every provider call with tokens, latency and feature, and never stores prompt or answer text', async () => {
    const s = await makeStudent();
    await chat(s.token, 'my very private question about quokkas');
    const rows = await AIUsageLog.find({ userId: s.user._id });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ feature: 'chat', status: 'success', provider: 'fake', model: 'fake-model-1', streamed: false });
    expect(rows[0]!.inputTokens).toBeGreaterThan(0); expect(rows[0]!.outputTokens).toBeGreaterThan(0);
    expect(rows[0]!.latencyMs).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(rows)).not.toMatch(/quokkas|helpful/); // metadata only
  });

  it('maintains per-day counters and reports today, 30-day history, per-feature totals and averages', async () => {
    const t = await makeTenant();
    const s = await studentWithResume(t.college._id);
    await chat(s.token); await chat(s.token);
    await analyzeResume(s.token, s.resumeId);
    fake.on('chat', () => aiErrors.unavailable());
    await chat(s.token);
    const u = (await GET(s.token, '/ai/usage')).body.data;
    expect(u.today).toMatchObject({ requests: 4, requestLimit: env.AI_DAILY_REQUEST_LIMIT, tokenLimit: env.AI_DAILY_TOKEN_LIMIT });
    expect(u.today.tokens).toBeGreaterThan(0);
    expect(u.today.resetsAt > new Date().toISOString()).toBe(true);
    expect(u.last30Days).toHaveLength(30);
    expect(u.last30Days.at(-1)).toMatchObject({ day: utcDay(), requests: 4 });
    expect(u.byFeature).toEqual(expect.arrayContaining([expect.objectContaining({ feature: 'chat', requests: 3, errors: 1 }), expect.objectContaining({ feature: 'resume_analysis', requests: 1, errors: 0 })]));
    expect(u.totals).toMatchObject({ requests: 4, errors: 1 });
    const counter = await AIUsageCounter.findOne({ userId: s.user._id, day: utcDay() });
    expect(counter!.requests).toBe(4);
  });

  it('lists individual calls, newest first, with pagination and error codes', async () => {
    const s = await makeStudent();
    await chat(s.token);
    fake.on('chat', () => aiErrors.timeout());
    await chat(s.token);
    const res = await GET(s.token, '/ai/usage/calls', { limit: 1 });
    expect(res.body.meta).toMatchObject({ total: 2, totalPages: 2 });
    expect(res.body.data[0]).toMatchObject({ status: 'error', errorCode: 'AI_TIMEOUT', feature: 'chat' });
    expect(res.body.data[0]).not.toHaveProperty('userId');
  });

  it('records streaming calls as streamed', async () => {
    const s = await makeStudent();
    await POST(s.token, '/ai/chat', { message: 'x', stream: true });
    expect((await AIUsageLog.findOne({ userId: s.user._id }))!.streamed).toBe(true);
  });
});

describe('per-user limits', () => {
  it('blocks the request once the daily request limit is reached, without calling the provider', async () => {
    (env as any).AI_DAILY_REQUEST_LIMIT = 3;
    const s = await makeStudent();
    for (let i = 0; i < 3; i++) expect((await chat(s.token)).status).toBe(200);
    const blocked = await chat(s.token);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('AI_LIMIT_REACHED');
    expect(blocked.body.error.message).toMatch(/limit of 3 AI requests/);
    expect(blocked.body.error.details).toMatchObject({ limit: 3, resource: 'requests' });
    expect(new Date(blocked.body.error.details.resetsAt).getTime()).toBeGreaterThan(Date.now());
    expect(fake.count('chat')).toBe(3);
    expect(await AIUsageLog.countDocuments({ userId: s.user._id, status: 'rate_limited' })).toBe(1);
    // blocked attempts do not inflate "requests"
    expect((await GET(s.token, '/ai/usage')).body.data.today.requests).toBe(3);
  });

  it('can never be exceeded by concurrent requests, and never wrongly blocks requests that are under it (atomic reservation)', async () => {
    (env as any).AI_DAILY_REQUEST_LIMIT = 5;
    fake.on('chat', async () => { await new Promise((r) => setTimeout(r, 30)); return 'ok'; });
    // Several brand-new students, each firing a burst on their FIRST request of the day: the counter document does not exist
    // yet, so the burst races to create it. Exactly `limit` must succeed every time, no fewer (false blocks) and no more.
    for (let round = 0; round < 6; round++) {
      const s = await makeStudent();
      const before = fake.count('chat');
      const results = await Promise.all(Array.from({ length: 16 }, () => chat(s.token)));
      expect(results.filter((r) => r.status === 200)).toHaveLength(5);
      expect(results.filter((r) => r.status === 429).every((r) => r.body.error.code === 'AI_LIMIT_REACHED')).toBe(true);
      expect(results.filter((r) => ![200, 429].includes(r.status))).toHaveLength(0);
      expect(fake.count('chat') - before).toBe(5);
      expect((await AIUsageCounter.findOne({ userId: s.user._id, day: utcDay() }))!.requests).toBe(5);
    }
  });

  it('reserveRequest: under true parallelism exactly `limit` reservations succeed on a first-ever burst (no false "limit reached")', async () => {
    (env as any).AI_DAILY_REQUEST_LIMIT = 5;
    for (let round = 0; round < 25; round++) { // many fresh counters: each round races to create the day's document
      const s = await makeStudent();
      const actor = { userId: String(s.user._id), collegeId: null };
      const out = await Promise.allSettled(Array.from({ length: 24 }, () => reserveRequest(actor)));
      const ok = out.filter((o) => o.status === 'fulfilled').length;
      const rejected = out.filter((o): o is PromiseRejectedResult => o.status === 'rejected');
      expect(ok, `round ${round}`).toBe(5);
      expect(rejected.every((r) => r.reason?.code === 'AI_LIMIT_REACHED')).toBe(true);
      expect((await AIUsageCounter.findOne({ userId: s.user._id, day: utcDay() }))!.requests).toBe(5);
    }
  });

  it('enforces the daily token allowance', async () => {
    (env as any).AI_DAILY_TOKEN_LIMIT = 1_000;
    const s = await makeStudent();
    fake.on('chat', () => 'x'.repeat(5_000)); // ~1250 output tokens: over the allowance in one call
    expect((await chat(s.token)).status).toBe(200);
    const blocked = await chat(s.token);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.details).toMatchObject({ resource: 'tokens', limit: 1_000 });
    expect(blocked.body.error.message).toMatch(/allowance/);
    expect(fake.count('chat')).toBe(1);
  });

  it('counts failed provider calls as requests (they still cost money) but not blocked ones', async () => {
    (env as any).AI_DAILY_REQUEST_LIMIT = 2;
    const s = await makeStudent();
    fake.on('chat', () => aiErrors.unavailable());
    expect((await chat(s.token)).status).toBe(502);
    expect((await chat(s.token)).status).toBe(502);
    expect((await chat(s.token)).status).toBe(429);
  });

  it('limits each student separately', async () => {
    (env as any).AI_DAILY_REQUEST_LIMIT = 1;
    const a = await makeStudent(); const b = await makeStudent();
    expect((await chat(a.token)).status).toBe(200);
    expect((await chat(a.token)).status).toBe(429);
    expect((await chat(b.token)).status).toBe(200);
  });

  it('applies the limit to background jobs too, and surfaces it on the analysis', async () => {
    (env as any).AI_DAILY_REQUEST_LIMIT = 1;
    const t = await makeTenant();
    const s = await studentWithResume(t.college._id);
    expect((await chat(s.token)).status).toBe(200);
    const a = await analyzeResume(s.token, s.resumeId);
    expect(a.status).toBe('failed');
    expect(a.error.code).toBe('AI_LIMIT_REACHED');
    expect(fake.count('analysis')).toBe(0);
  });

  it('repair retries count against the limit as separate requests', async () => {
    (env as any).AI_DAILY_REQUEST_LIMIT = 1;
    const t = await makeTenant();
    const s = await studentWithResume(t.college._id);
    fake.on('analysis', () => 'not json');
    const a = await analyzeResume(s.token, s.resumeId);
    expect(a.status).toBe('failed'); expect(a.error.code).toBe('AI_LIMIT_REACHED'); // 1st call used the budget; the repair was refused
    expect(fake.count('analysis')).toBe(1);
    void defaults;
  });
});

describe('college usage dashboard', () => {
  it('shows a college admin aggregate numbers for their own college only, with no student identities', async () => {
    const a = await makeTenant(); const b = await makeTenant();
    const s1 = await makeStudent(a.college._id); const s2 = await makeStudent(a.college._id); const sb = await makeStudent(b.college._id);
    await chat(s1.token); await chat(s1.token); await chat(s2.token); await chat(sb.token);
    fake.on('chat', () => aiErrors.timeout()); await chat(s2.token);
    const res = await GET(a.t.admin, '/ai/usage/college');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ activeStudents: 2, totals: { requests: 4, errors: 1 }, errorRate: 25 });
    expect(res.body.data.byFeature).toEqual([expect.objectContaining({ feature: 'chat', requests: 4 })]);
    expect(res.body.data.last30Days).toHaveLength(30);
    const text = JSON.stringify(res.body);
    for (const id of [String(s1.user._id), String(s2.user._id), s1.user.email, s2.user.email, s1.user.name]) expect(text).not.toContain(id);
    expect((await GET(b.t.admin, '/ai/usage/college')).body.data.totals.requests).toBe(1);
  });

  it('is forbidden to students, organizers and judges, and requires authentication', async () => {
    const t = await makeTenant();
    for (const tok of [t.t.student, t.t.organizer, t.t.judge]) expect((await GET(tok, '/ai/usage/college')).status).toBe(403);
    expect((await (await import('supertest')).default((await import('./helpers')).app).get('/api/v1/ai/usage/college')).status).toBe(401);
  });
});
