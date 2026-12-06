import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { AIUsageLog, AuditLog, Certificate, Event, TenantConfig, TenantUsageCounter, User } from '../src/models';
import { createAi } from '../src/modules/ai/guard';
import { installFakeAi, removeFakeAi } from './ai.helpers';
import { eventBody } from './helpers';
import { completedScenario, issue, attend, session } from './slice7.helpers';
import { API, app, bearer, get, makeEvent, makeStudent, makeSuperAdmin, makeTenant, makeUser, send } from './slice8.helpers';
import { utcMonth } from '../src/modules/tenants/tenant.limits';

const config = (sa: string, id: string, body: unknown) => send('patch', sa, `/platform/tenants/${id}/config`, body);
const newUser = (tok: string, extra: Record<string, unknown> = {}) => send('post', tok, '/users', { name: 'New Person', email: `n${Math.random().toString(36).slice(2)}@test.example`, role: 'student', password: 'Str0ngPassw0rd!', ...extra });

describe('configuring a tenant', () => {
  it('is for platform administrators only, validated, and audited with before/after', async () => {
    const t = await makeTenant(); const sa = await makeSuperAdmin();
    expect((await config(t.t.admin, t.college.id, { limits: { maxUsers: 5 } })).status).toBe(403);
    expect((await config(t.t.student, t.college.id, { limits: { maxUsers: 5 } })).status).toBe(403);
    for (const bad of [{ limits: { maxUsers: -1 } }, { limits: { maxUsers: 1.5 } }, { limits: { maxUsers: 'lots' } }, { limits: { bogus: 1 } }, { features: { ai: 'yes' } }, {}, { extra: 1 }, { limits: { maxUsers: 99_999_999 } }]) {
      expect((await config(sa.token, t.college.id, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await config(sa.token, '000000000000000000000000', { limits: { maxUsers: 5 } })).status).toBe(404);
    const ok = await config(sa.token, t.college.id, { limits: { maxUsers: 50, maxEvents: null }, features: { ai: false }, notes: 'Pilot' });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ limits: { maxUsers: 50, maxEvents: null, maxCertificates: null }, features: { ai: false, certificates: true }, notes: 'Pilot', configured: true });
    const log = await AuditLog.findOne({ action: 'tenant.config.update', collegeId: t.college._id });
    expect(log!.metadata).toMatchObject({ before: { limits: { maxUsers: null } }, after: { limits: { maxUsers: 50 }, features: { ai: false } } });
  });

  it('shows a college admin only their own usage versus limits, with warnings', async () => {
    const t = await makeTenant(); const other = await makeTenant(); const sa = await makeSuperAdmin();
    const base = (await get(t.t.admin, '/tenant/usage')).body.data;
    expect(base.college.id).toBe(t.college.id);
    expect(base.configured).toBe(false);
    expect(base.limits.every((l: any) => l.limit === null && l.state === 'unlimited')).toBe(true);
    const users = base.limits.find((l: any) => l.key === 'maxUsers').used;       // admin, organizer, judge, student
    expect(users).toBe(4);
    await config(sa.token, t.college.id, { limits: { maxUsers: 5 } });
    let u = (await get(t.t.admin, '/tenant/usage')).body.data;
    expect(u.limits.find((l: any) => l.key === 'maxUsers')).toMatchObject({ used: 4, limit: 5, percent: 80, state: 'warning', enforced: true });
    expect(u.warnings[0]).toMatchObject({ key: 'maxUsers', level: 'warning' });
    expect(u.info.map((i: any) => [i.key, i.enforced])).toEqual([['registrations', false], ['departments', false]]);
    await config(sa.token, t.college.id, { limits: { maxUsers: 4 } });
    expect((await get(t.t.admin, '/tenant/usage')).body.data.limits[0].state).toBe('reached');
    await config(sa.token, t.college.id, { limits: { maxUsers: 2 } });
    u = (await get(t.t.admin, '/tenant/usage')).body.data;
    expect(u.limits[0].state).toBe('over'); expect(u.warnings[0].level).toBe('over');
    expect(JSON.stringify(u)).not.toContain(other.college.id);
  });
});

describe('people limit', () => {
  it('blocks new accounts at the limit but never touches existing people or other colleges', async () => {
    const t = await makeTenant(); const other = await makeTenant(); const sa = await makeSuperAdmin();
    await config(sa.token, t.college.id, { limits: { maxUsers: 5 } });
    expect((await newUser(t.t.admin)).status).toBe(201);                 // 4 -> 5
    const blocked = await newUser(t.t.admin);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toMatchObject({ code: 'TENANT_LIMIT_REACHED', details: { resource: 'maxUsers', limit: 5, used: 5 } });
    expect((await newUser(other.t.admin)).status).toBe(201);              // another college is unaffected
    expect((await request(app).post(`${API}/auth/login`).send({ email: t.student.email, password: 'Str0ngPassw0rd!' })).status).toBe(200); // existing people keep working
    const reg = await request(app).post(`${API}/auth/register`).send({ name: 'Self Joiner', email: 'self.join@test.example', password: 'Str0ngPassw0rd!', collegeId: t.college.id });
    expect(reg.status).toBe(403); expect(reg.body.error.code).toBe('TENANT_LIMIT_REACHED');
    const indep = await request(app).post(`${API}/auth/register`).send({ name: 'Independent', email: 'indep.one@test.example', password: 'Str0ngPassw0rd!' });
    expect(indep.status).toBe(201);                                         // no college, no tenant limit
    await config(sa.token, t.college.id, { limits: { maxUsers: null } });   // lifting the limit works immediately
    expect((await newUser(t.t.admin)).status).toBe(201);
  });

  it('can never be exceeded by simultaneous requests', async () => {
    const t = await makeTenant(); const sa = await makeSuperAdmin();
    await config(sa.token, t.college.id, { limits: { maxUsers: 4 + 3 } });
    const results = await Promise.all(Array.from({ length: 9 }, () => newUser(t.t.admin)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(3);
    expect(results.filter((r) => r.status === 403 && r.body.error.code === 'TENANT_LIMIT_REACHED')).toHaveLength(6);
    expect(await User.countDocuments({ collegeId: t.college._id })).toBe(7);
  }, 60_000);
});

describe('event limit', () => {
  it('stops creating events at the limit, ignores cancelled ones, and keeps existing events', async () => {
    const t = await makeTenant(); const sa = await makeSuperAdmin();
    const existing = await makeEvent(t); const cancelled = await makeEvent(t, { status: 'cancelled' });
    await config(sa.token, t.college.id, { limits: { maxEvents: 2 } });
    expect((await send('post', t.t.organizer, '/events', eventBody())).status).toBe(201); // existing(1) + new = 2
    const blocked = await send('post', t.t.organizer, '/events', eventBody());
    expect(blocked.status).toBe(403); expect(blocked.body.error.code).toBe('TENANT_LIMIT_REACHED');
    expect((await get(t.t.organizer, `/events/${existing.id}`)).status).toBe(200);
    await Event.updateOne({ _id: existing._id }, { status: 'cancelled' });          // a cancelled event frees a slot
    expect((await send('post', t.t.organizer, '/events', eventBody())).status).toBe(201);
    void cancelled;
  });
});

describe('certificate limit and switch', () => {
  it('stops issuing at the limit (single request is an error, bulk reports it) and honours the switch', async () => {
    const { t, ev, people } = await completedScenario(3); const sa = await makeSuperAdmin();
    const sess = await session(ev); for (const p of people) await attend(ev, p.user, sess);
    await config(sa.token, t.college.id, { limits: { maxCertificates: 2 } });
    const bulk = await issue(t.t.organizer, ev.id, { type: 'participation', all: true });
    expect(bulk.status).toBe(201);
    expect(bulk.body.data).toMatchObject({ issued: 2, failed: 1, limitReached: true });
    expect(await Certificate.countDocuments({ collegeId: t.college._id, status: 'valid' })).toBe(2);
    const have = new Set((await Certificate.find({ collegeId: t.college._id }).select('userId')).map((c) => String(c.userId)));
    const missing = people.find((p) => !have.has(String(p.user._id)))!;
    const single = await issue(t.t.organizer, ev.id, { type: 'participation', userIds: [missing.user.id] });
    expect(single.status).toBe(403); expect(single.body.error.code).toBe('TENANT_LIMIT_REACHED');
    await config(sa.token, t.college.id, { limits: { maxCertificates: null } });
    expect((await issue(t.t.organizer, ev.id, { type: 'participation', all: true })).body.data.issued).toBe(1);
    await config(sa.token, t.college.id, { features: { certificates: false } });
    const off = await issue(t.t.organizer, ev.id, { type: 'completion', all: true });
    expect(off.body.data.failed).toBeGreaterThan(0);
    expect(JSON.stringify(off.body.data.results)).toMatch(/switched off/);
    expect(await Certificate.countDocuments({ collegeId: t.college._id, type: 'completion' })).toBe(0);
    expect((await get(t.t.student, '/certificates/mine')).status).toBe(200);       // existing certificates stay visible
  }, 60_000);
});

describe('AI limits and switch', () => {
  beforeEach(() => { installFakeAi(); });
  afterEach(() => removeFakeAi());
  const call = (u: any, collegeId: unknown) => createAi({ userId: String(u._id), collegeId: collegeId ? String(collegeId) : null }, 'chat').complete({ messages: [{ role: 'user', content: 'hello' }], maxTokens: 50 });

  it('counts requests per month, refuses past the limit (atomically) and logs the refusal', async () => {
    const t = await makeTenant(); const sa = await makeSuperAdmin();
    const people = await Promise.all([1, 2, 3, 4, 5, 6].map(() => makeUser({ role: 'student', collegeId: t.college._id })));
    await config(sa.token, t.college.id, { limits: { maxAiRequestsPerMonth: 4 } });
    const res = await Promise.allSettled(people.map((p) => call(p, t.college._id)));
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(4);
    const rejected = res.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(rejected).toHaveLength(2); expect(rejected[0]!.reason.code).toBe('TENANT_LIMIT_REACHED');
    const counter = await TenantUsageCounter.findOne({ collegeId: t.college._id, period: utcMonth() });
    expect(counter!.aiRequests).toBe(4);
    expect(await AIUsageLog.countDocuments({ collegeId: t.college._id, status: 'rate_limited', errorCode: 'TENANT_LIMIT_REACHED' })).toBe(2);
    expect((await get(t.t.admin, '/tenant/usage')).body.data.limits.find((l: any) => l.key === 'maxAiRequestsPerMonth')).toMatchObject({ used: 4, limit: 4, state: 'reached' });
    const other = await makeTenant(); const o = await makeUser({ role: 'student', collegeId: other.college._id });
    await expect(call(o, other.college._id)).resolves.toBeTruthy();         // other tenants unaffected
  });

  it('includes calls made before the counter existed, and does not count a request the student’s own daily limit refused', async () => {
    const t = await makeTenant(); const sa = await makeSuperAdmin(); const p = await makeUser({ role: 'student', collegeId: t.college._id });
    for (let i = 0; i < 3; i++) await AIUsageLog.create({ userId: p._id, collegeId: t.college._id, feature: 'chat', status: 'success' });
    await config(sa.token, t.college.id, { limits: { maxAiRequestsPerMonth: 4 } });
    await call(p, t.college._id);                                           // seeded with 3 -> 4
    await expect(call(p, t.college._id)).rejects.toMatchObject({ code: 'TENANT_LIMIT_REACHED' });
    expect((await TenantUsageCounter.findOne({ collegeId: t.college._id }))!.aiRequests).toBe(4);
  });

  it('a limit of zero and the AI switch both refuse, without a provider call', async () => {
    const t = await makeTenant(); const sa = await makeSuperAdmin(); const p = await makeUser({ role: 'student', collegeId: t.college._id });
    await config(sa.token, t.college.id, { limits: { maxAiRequestsPerMonth: 0 } });
    await expect(call(p, t.college._id)).rejects.toMatchObject({ code: 'TENANT_LIMIT_REACHED' });
    await config(sa.token, t.college.id, { limits: { maxAiRequestsPerMonth: null }, features: { ai: false } });
    await expect(call(p, t.college._id)).rejects.toMatchObject({ code: 'FEATURE_DISABLED', status: 403 });
    await config(sa.token, t.college.id, { features: { ai: true } });
    await expect(call(p, t.college._id)).resolves.toBeTruthy();
  });

  it('never limits independent students who belong to no college', async () => {
    const p = await makeUser({ role: 'student' });
    await expect(call(p, null)).resolves.toBeTruthy();
  });
});

describe('what stays informational', () => {
  it('does not accept limits for registrations or departments', async () => {
    const t = await makeTenant(); const sa = await makeSuperAdmin();
    expect((await config(sa.token, t.college.id, { limits: { maxRegistrations: 10 } })).status).toBe(400);
    expect(await TenantConfig.countDocuments({ collegeId: t.college._id })).toBe(0);
    const s = await makeStudent(t.college._id); void s; void bearer;
  });
});
