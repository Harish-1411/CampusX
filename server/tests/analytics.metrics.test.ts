import { describe, expect, it } from 'vitest';
import { AIUsageLog, Achievement, AttendanceRecord, Certificate, Event, Message, Notification, Registration, User } from '../src/models';
import { setAnalyticsCacheTtl } from '../src/modules/analytics/cache';
import { DAY, HOUR, at, award, certificate, checkIn, get, makeEvent, makeTenant, makeUser, pastEvent, registrant, fresh } from './slice8.helpers';

const MAR = 'from=2026-03-01&to=2026-03-31';

describe('date ranges', () => {
  it('counts a record at the first and last millisecond of the range, and nothing just outside', async () => {
    const t = await makeTenant();
    const ev = await pastEvent(t, at('2026-02-10T09:00:00Z'));
    await registrant(t, ev, at('2026-03-01T00:00:00.000Z'));      // first instant: in
    await registrant(t, ev, at('2026-03-31T23:59:59.999Z'));      // last instant: in
    await registrant(t, ev, at('2026-02-28T23:59:59.999Z'));      // just before: out
    await registrant(t, ev, at('2026-04-01T00:00:00.000Z'));      // just after: out
    const r = await get(t.t.admin, `/analytics/sections/events?${MAR}`);
    expect(r.status).toBe(200);
    expect(r.body.data.range).toMatchObject({ from: '2026-03-01', to: '2026-03-31', days: 31 });
    expect(r.body.data.totals.registrations.total).toBe(2);
    expect(r.body.data.trend).toHaveLength(31);
    expect(r.body.data.trend[0]).toMatchObject({ bucket: '2026-03-01', registrations: 1 });
    expect(r.body.data.trend[30]).toMatchObject({ bucket: '2026-03-31', registrations: 1 });
    expect(r.body.data.trend.reduce((a: number, b: any) => a + b.registrations, 0)).toBe(2);
  });

  it('rejects impossible, reversed and over-long ranges', async () => {
    const t = await makeTenant();
    for (const qs of ['from=2026-02-30&to=2026-03-01', 'from=nope', 'from=2026-03-10&to=2026-03-01', 'from=2025-01-01&to=2026-03-01']) {
      const r = await get(t.t.admin, `/analytics/summary?${qs}`);
      expect(r.status, qs).toBe(400);
      expect(r.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect((await get(t.t.admin, '/analytics/sections/events?granularity=hour')).status).toBe(400);
    expect((await get(t.t.admin, '/analytics/sections/nonsense')).status).toBe(400);
    expect((await get(t.t.admin, '/analytics/summary?category=bogus')).status).toBe(400);
  });

  it('defaults to the last 30 days, and groups into weeks and months for long ranges', async () => {
    const t = await makeTenant();
    const d = await get(t.t.admin, '/analytics/sections/events');
    expect(d.body.data.range.days).toBe(30);
    const w = await get(t.t.admin, '/analytics/sections/events?from=2026-01-01&to=2026-06-30');
    expect(w.body.data.granularity).toBe('week');
    const m = await get(t.t.admin, '/analytics/sections/events?from=2025-12-01&to=2026-11-30');
    expect(m.body.data.granularity).toBe('month');
    expect(m.body.data.trend.map((x: any) => x.bucket).slice(0, 2)).toEqual(['2025-12-01', '2026-01-01']);
    expect(w.body.data.trend[0].bucket).toBe('2025-12-29'); // weeks start on Monday
  });
});

describe('empty data', () => {
  it('returns zeros and null rates (never 0%) for a tenant with no activity', async () => {
    const t = await makeTenant();
    const s = await get(t.t.admin, `/analytics/summary?${MAR}&compare=true`);
    expect(s.status).toBe(200);
    const card = (k: string) => s.body.data.cards.find((c: any) => c.key === k);
    expect(card('events_created')).toMatchObject({ value: 0, previous: 0, change: 0, changePercent: null });
    expect(card('attendance_rate').value).toBeNull();
    expect(card('capacity_utilization').value).toBeNull();
    expect(card('certificates_issued').value).toBe(0);
    for (const sec of ['events', 'attendance', 'students', 'certificates', 'gamification', 'ai', 'communications']) {
      const r = await get(t.t.admin, `/analytics/sections/${sec}?${MAR}`);
      expect(r.status, sec).toBe(200);
      expect(r.body.data.trend).toHaveLength(31);
    }
    expect((await get(t.t.admin, `/analytics/events?${MAR}`)).body.data).toEqual([]);
  });
});

describe('events, registrations and capacity', () => {
  it('counts lifecycle milestones once, by when they happened, and utilisation only over events that have a capacity', async () => {
    const t = await makeTenant();
    const hist = (to: string, when: string) => ({ from: 'x', to, by: t.organizer._id, at: at(when) });
    const published = await pastEvent(t, at('2026-03-20T09:00:00Z'), { createdAt: at('2026-03-02T00:00:00Z'), capacity: 10, confirmedCount: 4, statusHistory: [hist('published', '2026-03-05T00:00:00Z'), hist('completed', '2026-03-21T00:00:00Z'), hist('completed', '2026-03-22T00:00:00Z')] });
    await pastEvent(t, at('2026-03-25T09:00:00Z'), { createdAt: at('2026-02-01T00:00:00Z'), capacity: 10, confirmedCount: 10, statusHistory: [hist('published', '2026-02-02T00:00:00Z')] });
    await pastEvent(t, at('2026-03-26T09:00:00Z'), { createdAt: at('2026-03-03T00:00:00Z') }); // no capacity at all
    await makeEvent(t, { status: 'cancelled', createdAt: at('2026-03-04T00:00:00Z'), statusHistory: [hist('cancelled', '2026-03-06T00:00:00Z')] });
    await registrant(t, published, at('2026-03-06T00:00:00Z'));
    const r = (await get(t.t.admin, `/analytics/sections/events?${MAR}`)).body.data.totals;
    expect(r.created).toBe(3);                   // the Feb event was created outside the range
    expect(r.published).toBe(1);                 // only the 5 March publication
    expect(r.completed).toBe(1);                 // two "completed" entries of one event count once
    expect(r.cancelled).toBe(1);
    expect(r.registrations).toMatchObject({ total: 1, confirmed: 1 });
    expect(r.capacity).toMatchObject({ eventsHeld: 3, eventsWithCapacity: 2, eventsWithoutCapacity: 1, seats: 20, seatsTaken: 14, utilizationPercent: 70 });
  });

  it('never invents a utilisation figure when no event has a capacity', async () => {
    const t = await makeTenant();
    await pastEvent(t, at('2026-03-20T09:00:00Z'));
    const r = (await get(t.t.admin, `/analytics/sections/events?${MAR}`)).body.data.totals;
    expect(r.capacity.utilizationPercent).toBeNull();
    expect(r.capacity.eventsWithoutCapacity).toBe(1);
  });
});

describe('attendance', () => {
  it('derives attended / late / excused / absent from verified records and only judges ended events', async () => {
    const t = await makeTenant();
    const ev = await pastEvent(t, at('2026-03-10T09:00:00Z'));
    const [a, b, c, d] = [await registrant(t, ev, at('2026-03-01T00:00:00Z')), await registrant(t, ev, at('2026-03-01T00:00:00Z')), await registrant(t, ev, at('2026-03-01T00:00:00Z')), await registrant(t, ev, at('2026-03-01T00:00:00Z'))];
    await checkIn(ev, a, at('2026-03-10T09:05:00Z'));
    await checkIn(ev, b, at('2026-03-10T09:40:00Z'), 'late');
    await checkIn(ev, c, at('2026-03-10T09:00:00Z'), 'excused');
    void d; // never checked in
    await registrant(t, ev, at('2026-03-01T00:00:00Z'), { status: 'cancelled' }); // cancelled registrations are not "registered"
    const r = (await get(t.t.admin, `/analytics/sections/attendance?${MAR}`)).body.data;
    expect(r.totals).toMatchObject({ eventsHeld: 1, eventsEnded: 1, registered: 4, checkedIn: 2, late: 1, excused: 1, absent: 1, pending: 0, attendanceRate: 66.7, lateRate: 50 });
    const day = r.trend.find((x: any) => x.bucket === '2026-03-10');
    expect(day).toMatchObject({ checkIns: 2, late: 1 });
    expect(r.extra.events[0]).toMatchObject({ registered: 4, checkedIn: 2, absent: 1, attendanceRate: 66.7 });
  });

  it('keeps a running event out of the rate and reports its missing check-ins as pending, not absent', async () => {
    const t = await makeTenant();
    const now = Date.now();
    const live = await makeEvent(t, { status: 'ongoing', startAt: new Date(now - HOUR), endAt: new Date(now + 3 * HOUR) });
    const a = await registrant(t, live, new Date(now - DAY)); await registrant(t, live, new Date(now - DAY));
    await checkIn(live, a, new Date(now - 30 * 60_000));
    const from = new Date(now - 2 * DAY).toISOString().slice(0, 10), to = new Date(now + DAY).toISOString().slice(0, 10);
    const r = (await get(t.t.admin, `/analytics/sections/attendance?from=${from}&to=${to}`)).body.data.totals;
    expect(r).toMatchObject({ eventsInProgress: 1, eventsEnded: 0, checkedIn: 1, pending: 1, absent: 0, attendanceRate: null });
  });

  it('ignores an attendance record whose registration is not confirmed, so attended can never exceed registered', async () => {
    const t = await makeTenant();
    const ev = await pastEvent(t, at('2026-03-10T09:00:00Z'));
    const x = await registrant(t, ev, at('2026-03-01T00:00:00Z'), { status: 'cancelled' });
    await checkIn(ev, x, at('2026-03-10T09:05:00Z'));
    const r = (await get(t.t.admin, `/analytics/sections/attendance?${MAR}`)).body.data.totals;
    expect(r.checkedIn).toBe(0);
  });

  it('filters by department using the student’s department', async () => {
    const t = await makeTenant();
    const ev = await pastEvent(t, at('2026-03-10T09:00:00Z'));
    const inDept = await registrant(t, ev, at('2026-03-01T00:00:00Z'), { departmentId: t.dept._id });
    const other = await registrant(t, ev, at('2026-03-01T00:00:00Z'));
    await checkIn(ev, inDept, at('2026-03-10T09:05:00Z')); await checkIn(ev, other, at('2026-03-10T09:05:00Z'));
    const all = (await get(t.t.admin, `/analytics/sections/attendance?${MAR}`)).body.data.totals;
    const dept = (await get(t.t.admin, `/analytics/sections/attendance?${MAR}&departmentId=${t.dept.id}`)).body.data.totals;
    expect(all).toMatchObject({ registered: 2, checkedIn: 2 });
    expect(dept).toMatchObject({ registered: 1, checkedIn: 1, attendanceRate: 100 });
  });
});

describe('students', () => {
  it('counts distinct active students, repeat participants and where they come from', async () => {
    const t = await makeTenant();
    const other = await makeTenant();
    const e1 = await pastEvent(t, at('2026-03-10T09:00:00Z')), e2 = await pastEvent(t, at('2026-03-12T09:00:00Z'));
    const a = await registrant(t, e1, at('2026-03-02T00:00:00Z'));
    await Registration.create({ collegeId: e2.collegeId, eventId: e2._id, userId: a.user._id, participantCollegeId: t.college._id, status: 'confirmed', registeredAt: at('2026-03-03T00:00:00Z') });
    await checkIn(e1, a, at('2026-03-10T09:05:00Z'));                                     // same student: still ONE active student
    await registrant(t, e1, at('2026-03-04T00:00:00Z'), { collegeId: other.college._id }); // a student of another college
    await registrant(t, e1, at('2026-03-05T00:00:00Z'), { collegeId: null });             // independent student
    await registrant(t, e1, at('2026-04-05T00:00:00Z'));                                  // outside the range
    const r = (await get(t.t.admin, `/analytics/sections/students?${MAR}`)).body.data;
    expect(r.totals).toMatchObject({ activeParticipants: 3, repeatParticipants: 1, origin: { ownCollege: 1, otherColleges: 1, independent: 1 } });
    expect(r.totals.registrationsPerParticipant).toBeCloseTo(1.3, 1);
    expect(r.totals.totalStudents).toBe(3); // the tenant's own roster: seeded student + two registrants
    const dept = r.extra.find((d: any) => d.departmentId === t.dept.id);
    expect(dept).toMatchObject({ students: 1, participants: 0, participationRate: 0 });
  });
});

describe('certificates', () => {
  it('counts issued, revoked and the revocation rate of what was issued in the period', async () => {
    const t = await makeTenant();
    const ev = await pastEvent(t, at('2026-03-10T09:00:00Z'));
    const [u1, u2, u3] = [await makeUser({ role: 'student', collegeId: t.college._id }), await makeUser({ role: 'student', collegeId: t.college._id }), await makeUser({ role: 'student', collegeId: t.college._id })];
    await certificate(ev, u1, at('2026-03-11T00:00:00Z'));
    await certificate(ev, u2, at('2026-03-12T00:00:00Z'), { status: 'revoked', revokedAt: at('2026-03-20T00:00:00Z') });
    await certificate(ev, u3, at('2026-02-12T00:00:00Z'), { status: 'revoked', revokedAt: at('2026-03-15T00:00:00Z') }); // issued before, revoked inside
    const r = (await get(t.t.admin, `/analytics/sections/certificates?${MAR}`)).body.data;
    expect(r.totals).toMatchObject({ issued: 2, revoked: 2, validNow: 1, recipients: 2, revocationRate: 50 });
    expect(r.totals.topEvents[0]).toMatchObject({ title: ev.title, issued: 2 });
    expect(r.trend.find((x: any) => x.bucket === '2026-03-20').revoked).toBe(1);
  });
});

describe('gamification', () => {
  it('sums points and badges in range and keeps anonymous students anonymous on the leaderboard summary', async () => {
    const t = await makeTenant();
    const s1 = await makeUser({ role: 'student', collegeId: t.college._id, name: 'Visible Vera' });
    const s2 = await makeUser({ role: 'student', collegeId: t.college._id, name: 'Hidden Hari' });
    await User.updateOne({ _id: s2._id }, { leaderboardVisibility: 'anonymous' });
    await award(s1, t.college._id, at('2026-03-05T00:00:00Z'), 50); await award(s1, t.college._id, at('2026-03-06T00:00:00Z'), 20);
    await award(s2, t.college._id, at('2026-03-07T00:00:00Z'), 90); await award(s2, t.college._id, at('2026-02-07T00:00:00Z'), 500);
    await Achievement.create({ userId: s1._id, collegeId: t.college._id, kind: 'badge', badge: 'coder', title: 'Coder', sourceKey: 'b1', awardedAt: at('2026-03-08T00:00:00Z') });
    const r = (await get(t.t.admin, `/analytics/sections/gamification?${MAR}`)).body.data;
    expect(r.totals).toMatchObject({ pointsAwarded: 160, pointAwards: 3, studentsWithPoints: 2, averagePointsPerStudent: 80, badgesAwarded: 1, achievementParticipants: 2 });
    expect(r.totals.leaderboard.map((x: any) => [x.rank, x.points])).toEqual([[1, 90], [2, 70]]);
    expect(JSON.stringify(r)).not.toContain('Hidden Hari');
    expect(r.totals.leaderboard[1].name).toBe('Visible Vera');
  });
});

describe('AI usage', () => {
  const log = (t: any, userId: unknown, createdAt: Date, extra: Record<string, unknown> = {}) => AIUsageLog.create({ userId, collegeId: t.college._id, feature: 'chat', status: 'success', inputTokens: 100, outputTokens: 50, latencyMs: 200, createdAt, ...extra });
  it('totals real calls, withholds small user cohorts and is unavailable under event/department filters', async () => {
    const t = await makeTenant();
    const users = await Promise.all([1, 2].map(() => makeUser({ role: 'student', collegeId: t.college._id })));
    await log(t, users[0]!._id, at('2026-03-05T10:00:00Z')); await log(t, users[1]!._id, at('2026-03-05T11:00:00Z'), { status: 'error', latencyMs: 0 });
    await log(t, users[0]!._id, at('2026-03-06T10:00:00Z'), { status: 'rate_limited', inputTokens: 0, outputTokens: 0 });
    let r = (await get(t.t.admin, `/analytics/sections/ai?${MAR}`)).body.data;
    expect(r.totals).toMatchObject({ requests: 2, tokens: 300, errors: 1, errorRate: 50, limitHits: 1, activeUsers: null, activeUsersWithheld: true, averageLatencyMs: 200 });
    const u3 = await makeUser({ role: 'student', collegeId: t.college._id });
    await log(t, u3._id, at('2026-03-07T10:00:00Z'));
    r = (await get(t.t.admin, `/analytics/sections/ai?${MAR}`)).body.data;
    expect(r.totals.activeUsers).toBe(3);
    expect(JSON.stringify(r)).not.toMatch(new RegExp(String(users[0]!._id)));
    const f = (await get(t.t.admin, `/analytics/sections/ai?${MAR}&departmentId=${t.dept.id}`)).body.data;
    expect(f).toMatchObject({ available: false, totals: null });
    expect(f.reason).toMatch(/cannot be filtered/);
  });
});

describe('notifications and chat', () => {
  it('aggregates notification and message volume without reading any message text', async () => {
    const t = await makeTenant();
    const mk = (readAt: Date | null, createdAt: Date) => Notification.create({ userId: t.student._id, collegeId: t.college._id, type: 'system', category: 'system', title: 'x', message: 'secret body', readAt, createdAt });
    await mk(new Date(), at('2026-03-05T00:00:00Z')); await mk(null, at('2026-03-05T00:00:00Z')); await mk(null, at('2026-02-05T00:00:00Z'));
    const conv = new (await import('mongoose')).default.Types.ObjectId();
    const msg = (kind: string, deletedAt: Date | null, n: number) => Message.collection.insertOne({ conversationId: conv, collegeId: t.college._id, senderId: t.student._id, seq: n, kind, body: 'TOP SECRET CHAT TEXT', deletedAt, createdAt: at('2026-03-09T00:00:00Z'), updatedAt: new Date() });
    await msg('text', null, 1); await msg('announcement', null, 2); await msg('system', null, 3); await msg('text', new Date(), 4);
    const r = (await get(t.t.admin, `/analytics/sections/communications?${MAR}`));
    expect(r.body.data.totals.notifications).toMatchObject({ sent: 2, read: 1, readRate: 50 });
    expect(r.body.data.totals.chat).toMatchObject({ messages: 2, activeConversations: 1, activeSenders: null, activeSendersWithheld: true });
     // March 2026 is more than 180 days before "now" in the tests' clock only if now is later; asserted below
    expect(r.body.data.totals.coverage).toMatchObject({ notificationRetentionDays: 180, partial: true }); // 1 Mar 2026 is > 180 days before the test clock
    expect(JSON.stringify(r.body)).not.toContain('TOP SECRET');
    expect(JSON.stringify(r.body)).not.toContain('secret body');
    const ev = (await get(t.t.admin, `/analytics/sections/communications?${MAR}&departmentId=${t.dept.id}`)).body.data.totals;
    expect(ev.available).toEqual({ notifications: false, chat: false });
  });
});

describe('comparison period', () => {
  it('compares with the equally long period just before and reports change', async () => {
    const t = await makeTenant();
    const ev = await pastEvent(t, at('2026-02-10T09:00:00Z'));
    for (const d of ['2026-02-05', '2026-02-06']) await registrant(t, ev, at(`${d}T00:00:00Z`));            // previous period
    for (const d of ['2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08']) await registrant(t, ev, at(`${d}T00:00:00Z`)); // selected period
    const r = (await get(t.t.admin, `/analytics/summary?from=2026-03-01&to=2026-03-28&compare=true`)).body.data;
    expect(r.previousRange).toMatchObject({ from: '2026-02-01', to: '2026-02-28', days: 28 });
    expect(r.cards.find((c: any) => c.key === 'registrations')).toMatchObject({ value: 4, previous: 2, change: 2, changePercent: 100 });
    const without = (await get(t.t.admin, `/analytics/summary?from=2026-03-01&to=2026-03-28`)).body.data;
    expect(without.previousRange).toBeNull();
    expect(without.cards[0].previous).toBeNull();
  });
});

describe('analytics never change source data', () => {
  it('leaves every source collection untouched', async () => {
    const t = await makeTenant();
    const ev = await pastEvent(t, at('2026-03-10T09:00:00Z')); const a = await registrant(t, ev, at('2026-03-02T00:00:00Z')); await checkIn(ev, a, at('2026-03-10T09:01:00Z'));
    const snap = async () => JSON.stringify([await Event.find().sort('_id').lean(), await Registration.find().sort('_id').lean(), await AttendanceRecord.find().sort('_id').lean(), await Certificate.countDocuments(), await Notification.countDocuments()]);
    const before = await snap();
    for (const sec of ['events', 'attendance', 'students', 'certificates', 'gamification', 'ai', 'communications']) await get(t.t.admin, `/analytics/sections/${sec}?${MAR}`);
    await get(t.t.admin, `/analytics/summary?${MAR}&compare=true`); await get(t.t.admin, `/analytics/events?${MAR}`); await get(t.t.admin, `/analytics/events/${ev.id}`);
    expect(await snap()).toBe(before);
  });
});

describe('caching', () => {
  it('serves a repeated request from a short-lived cache keyed by scope, and never across tenants', async () => {
    setAnalyticsCacheTtl(60);
    try {
      const a = await makeTenant(), b = await makeTenant();
      const evA = await pastEvent(a, at('2026-03-10T09:00:00Z'));
      await registrant(a, evA, at('2026-03-02T00:00:00Z'));
      const first = (await get(a.t.admin, `/analytics/sections/events?${MAR}`)).body.data.totals.registrations.total;
      await registrant(a, evA, at('2026-03-03T00:00:00Z'));
      const cached = (await get(a.t.admin, `/analytics/sections/events?${MAR}`)).body.data.totals.registrations.total;
      const other = (await get(b.t.admin, `/analytics/sections/events?${MAR}`)).body.data.totals.registrations.total;
      expect([first, cached, other]).toEqual([1, 1, 0]);
      fresh();
      expect((await get(a.t.admin, `/analytics/sections/events?${MAR}`)).body.data.totals.registrations.total).toBe(2);
    } finally { setAnalyticsCacheTtl(0); }
  });
});
