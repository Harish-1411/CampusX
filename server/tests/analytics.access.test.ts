import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { AuditLog, TenantConfig } from '../src/models';
import { API, app, at, bearer, certificate, checkIn, get, makeSuperAdmin, makeTenant, makeUser, pastEvent, registrant, send, award } from './slice8.helpers';

const MAR = 'from=2026-03-01&to=2026-03-31';
const PATHS = ['/analytics/summary', '/analytics/sections/events', '/analytics/events', '/analytics/colleges', '/reports/export?type=events_trend', '/platform/overview', '/platform/tenants', '/ops/status', '/tenant/usage'];

describe('who may use analytics', () => {
  it('requires authentication everywhere', async () => {
    for (const p of PATHS) expect((await request(app).get(`${API}${p}`)).status, p).toBe(401);
  });

  it('keeps students, organizers and judges out of college analytics, and everyone but a platform admin out of the platform area', async () => {
    const t = await makeTenant();
    for (const tok of [t.t.student, t.t.organizer, t.t.judge]) {
      for (const p of ['/analytics/summary', '/analytics/sections/events', '/analytics/events', '/tenant/usage']) expect((await get(tok, p)).status, p).toBe(403);
    }
    for (const p of ['/analytics/colleges', '/platform/overview', '/platform/tenants', '/ops/status']) {
      expect((await get(t.t.admin, p)).status, `college admin ${p}`).toBe(403);
      expect((await get(t.t.organizer, p)).status, `organizer ${p}`).toBe(403);
    }
    expect((await get(t.t.admin, '/analytics/me')).status).toBe(403);
    expect(await AuditLog.countDocuments({ action: 'authz.denied', actorId: t.admin._id })).toBeGreaterThan(0);
  });

  it('lets a college admin and a platform admin in', async () => {
    const t = await makeTenant(); const sa = await makeSuperAdmin();
    expect((await get(t.t.admin, '/analytics/summary')).status).toBe(200);
    expect((await get(sa.token, '/analytics/summary')).status).toBe(200);
    expect((await get(sa.token, '/analytics/colleges')).status).toBe(200);
  });
});

describe('tenant isolation', () => {
  it('shows each college only its own numbers, whatever the filters say', async () => {
    const a = await makeTenant(), b = await makeTenant();
    const evA = await pastEvent(a, at('2026-03-10T09:00:00Z')), evB = await pastEvent(b, at('2026-03-11T09:00:00Z'), { title: 'Beta Secret Summit' });
    const ra = await registrant(a, evA, at('2026-03-02T00:00:00Z')); await checkIn(evA, ra, at('2026-03-10T09:05:00Z'));
    for (let i = 0; i < 3; i++) { const r = await registrant(b, evB, at('2026-03-03T00:00:00Z')); await certificate(evB, r.user, at('2026-03-12T00:00:00Z')); await award(r.user, b.college._id, at('2026-03-12T00:00:00Z'), 10); }
    const sec = async (tok: string, s: string, extra = '') => (await get(tok, `/analytics/sections/${s}?${MAR}${extra}`)).body.data.totals;
    expect((await sec(a.t.admin, 'events')).registrations.total).toBe(1);
    expect((await sec(b.t.admin, 'events')).registrations.total).toBe(3);
    expect((await sec(a.t.admin, 'certificates')).issued).toBe(0);
    expect((await sec(b.t.admin, 'certificates')).issued).toBe(3);
    expect((await sec(a.t.admin, 'gamification')).pointsAwarded).toBe(0);
    expect((await sec(a.t.admin, 'attendance')).checkedIn).toBe(1);
    // Own college id is harmless; another college's id, event or department simply does not exist for this caller.
    expect((await get(a.t.admin, `/analytics/summary?collegeId=${a.college.id}`)).status).toBe(200);
    for (const q of [`collegeId=${b.college.id}`, `eventId=${evB.id}`, `departmentId=${b.dept.id}`]) {
      const r = await get(a.t.admin, `/analytics/sections/events?${MAR}&${q}`);
      expect(r.status, q).toBe(404);
    }
    expect((await get(a.t.admin, `/analytics/events/${evB.id}`)).status).toBe(404);
    expect((await get(a.t.admin, `/analytics/events/${evA.id}`)).status).toBe(200);
    const table = await get(a.t.admin, `/analytics/events?${MAR}`);
    expect(JSON.stringify(table.body)).not.toContain('Beta Secret Summit');
    expect((await get(a.t.admin, '/analytics/events/not-an-id')).status).toBe(400);
  });

  it('gives the platform administrator totals across colleges, narrowable to one, with aggregates only', async () => {
    const a = await makeTenant(), b = await makeTenant(); const sa = await makeSuperAdmin();
    const [evA, evB] = [await pastEvent(a, at('2026-03-10T09:00:00Z')), await pastEvent(b, at('2026-03-10T09:00:00Z'))];
    const named = await registrant(a, evA, at('2026-03-02T00:00:00Z')); await registrant(b, evB, at('2026-03-02T00:00:00Z'));
    await award(named.user, a.college._id, at('2026-03-05T00:00:00Z'), 40);
    const all = (await get(sa.token, `/analytics/sections/events?${MAR}`)).body.data;
    const one = (await get(sa.token, `/analytics/sections/events?${MAR}&collegeId=${a.college.id}`)).body.data;
    expect(all.scope.level).toBe('platform'); expect(all.totals.registrations.total).toBeGreaterThanOrEqual(2);
    expect(one.scope).toMatchObject({ level: 'college', collegeId: a.college.id }); expect(one.totals.registrations.total).toBe(1);
    const g = (await get(sa.token, `/analytics/sections/gamification?${MAR}`)).body.data;
    expect(g.totals.leaderboard).toBeNull();            // no student names in the platform-wide view
    expect(JSON.stringify(g)).not.toContain(named.user.name);
    expect((await get(sa.token, `/analytics/sections/students?${MAR}&departmentId=${a.dept.id}`)).status).toBe(400); // department needs a college
    expect((await get(sa.token, `/analytics/sections/events?${MAR}&collegeId=000000000000000000000000`)).status).toBe(404);
    const cb = await get(sa.token, `/analytics/colleges?${MAR}&search=${encodeURIComponent(a.college.name)}`);
    expect(cb.body.data).toHaveLength(1); expect(cb.body.data[0]).toMatchObject({ collegeId: a.college.id, registrations: 1 });
  });

  it('drill-down contains counts only — never a person', async () => {
    const t = await makeTenant();
    const ev = await pastEvent(t, at('2026-03-10T09:00:00Z'), { capacity: 4, confirmedCount: 2 });
    const r1 = await registrant(t, ev, at('2026-03-02T00:00:00Z')); const r2 = await registrant(t, ev, at('2026-03-02T00:00:00Z'));
    await checkIn(ev, r1, at('2026-03-10T09:05:00Z')); await certificate(ev, r1.user, at('2026-03-12T00:00:00Z'));
    const r = (await get(t.t.admin, `/analytics/events/${ev.id}`)).body.data;
    expect(r.registrations).toMatchObject({ confirmed: 2, total: 2 });
    expect(r.capacity).toMatchObject({ seats: 4, taken: 2, utilizationPercent: 50 });
    expect(r.attendance).toMatchObject({ checkedIn: 1, absent: 1, attendanceRate: 50 });
    expect(r.certificates).toMatchObject({ valid: 1, revoked: 0 });
    const text = JSON.stringify(r);
    for (const u of [r1.user, r2.user]) { expect(text).not.toContain(u.email); expect(text).not.toContain(u.name); }
  });
});

describe('student analytics', () => {
  it('shows a student only their own data and honours the college switch', async () => {
    const t = await makeTenant();
    const ev = await pastEvent(t, at('2026-03-10T09:00:00Z'));
    const me = { user: t.student, reg: (await registrant(t, ev, at('2026-03-02T00:00:00Z')).then(() => null)) as any };
    const mine = await (await import('../src/models')).Registration.create({ collegeId: t.college._id, eventId: ev._id, userId: t.student._id, participantCollegeId: t.college._id, status: 'confirmed', registeredAt: at('2026-03-02T00:00:00Z') });
    await checkIn(ev, { user: t.student, reg: mine }, at('2026-03-10T09:05:00Z'));
    await award(t.student, t.college._id, at('2026-03-11T00:00:00Z'), 30);
    void me;
    const r = (await get(t.t.student, `/analytics/me?${MAR}`)).body.data;
    expect(r.totals).toMatchObject({ registrations: 1, eventsAttended: 1, eventsEnded: 1, attendanceRate: 100, pointsEarned: 30 });
    const other = await get(t.t.admin, '/analytics/me'); expect(other.status).toBe(403);
    const sa = await makeSuperAdmin();
    await send('patch', sa.token, `/platform/tenants/${t.college.id}/config`, { features: { studentAnalytics: false } });
    const off = await get(t.t.student, `/analytics/me?${MAR}`);
    expect(off.status).toBe(403); expect(off.body.error.code).toBe('FEATURE_DISABLED');
    expect(await TenantConfig.countDocuments({ collegeId: t.college._id })).toBe(1);
  });
});
