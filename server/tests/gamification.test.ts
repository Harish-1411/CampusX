import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { Achievement, AuditLog, BadgeDefinition, CareerRoadmap, InterviewSession, JobMatch, Notification, PointRule, ResumeAnalysis, User } from '../src/models';
import { awardPoints, evaluateBadges } from '../src/modules/gamification/award.service';
import { settleGamification } from '../src/modules/gamification/tracker';
import { scenario, startEvent } from './attendance.helpers';
import { API, app, attend, bearer, completedScenario, issue, makeStudent, makeTenant, makeUser, session, tokenFor } from './slice7.helpers';

const oid = () => new mongoose.Types.ObjectId();
const profile = (token: string) => request(app).get(`${API}/gamification/me/profile`).set(bearer(token));
const patchRule = (token: string, key: string, body: Record<string, unknown>) => request(app).patch(`${API}/gamification/rules/${key}`).set(bearer(token)).send(body);
const post = (token: string, path: string, body: Record<string, unknown> = {}) => request(app).post(`${API}/gamification${path}`).set(bearer(token)).send(body);

describe('point rules (configurable, college-scoped)', () => {
  it('shows the catalogue defaults and lets only a college admin change them', async () => {
    const t = await makeTenant();
    const list = await request(app).get(`${API}/gamification/rules`).set(bearer(t.t.student));
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(7);
    expect(list.body.data.find((r: any) => r.key === 'attendance_verified')).toMatchObject({ points: 10, active: true, isDefault: true });
    expect((await patchRule(t.t.student, 'attendance_verified', { points: 99 })).status).toBe(403);
    expect((await patchRule(t.t.organizer, 'attendance_verified', { points: 99 })).status).toBe(403);
    expect((await patchRule(t.t.judge, 'attendance_verified', { points: 99 })).status).toBe(403);
    const res = await patchRule(t.t.admin, 'attendance_verified', { points: 25, maxPerUser: 4 });
    expect(res.body.data).toMatchObject({ points: 25, active: true, maxPerUser: 4, isDefault: false });
    const after = await request(app).get(`${API}/gamification/rules`).set(bearer(t.t.student));
    expect(after.body.data.find((r: any) => r.key === 'attendance_verified').points).toBe(25);
  });

  it('validates keys and values, and rejects unsupported activities', async () => {
    const t = await makeTenant();
    expect((await patchRule(t.t.admin, 'invent_my_own', { points: 5 })).status).toBe(400);
    expect((await patchRule(t.t.admin, 'attendance_verified', { points: -1 })).status).toBe(400);
    expect((await patchRule(t.t.admin, 'attendance_verified', { points: 1_000_000 })).status).toBe(400);
    expect((await patchRule(t.t.admin, 'attendance_verified', { points: 1.5 })).status).toBe(400);
    expect((await patchRule(t.t.admin, 'attendance_verified', {})).status).toBe(400);
    expect((await patchRule(t.t.admin, 'attendance_verified', { points: 5, extra: 1 })).status).toBe(400);
  });

  it('never leaks one college’s configuration into another, and audits every change', async () => {
    const A = await makeTenant(); const B = await makeTenant();
    await patchRule(A.t.admin, 'event_completion', { points: 77 });
    const b = await request(app).get(`${API}/gamification/rules`).set(bearer(B.t.admin));
    expect(b.body.data.find((r: any) => r.key === 'event_completion').points).toBe(20);
    expect(await PointRule.countDocuments({ collegeId: B.college._id })).toBe(0);
    const log = await AuditLog.findOne({ action: 'gamification.rule.update', collegeId: A.college._id });
    expect(log!.metadata).toMatchObject({ key: 'event_completion', before: { points: 20 }, after: { points: 77 } });
    expect(String(log!.actorId)).toBe(String(A.admin._id));
  });

  it('a switched-off rule awards nothing', async () => {
    const t = await makeTenant();
    await patchRule(t.t.admin, 'attendance_verified', { active: false });
    const r = await awardPoints({ userId: t.student.id, ruleKey: 'attendance_verified', activityRef: `event:${oid()}` });
    expect(r.status).toBe('inactive');
    expect(await Achievement.countDocuments({ userId: t.student._id })).toBe(0);
  });
});

describe('awarding points (verified, idempotent, race-safe)', () => {
  it('records the award with rule, reason, time and updates the running total once', async () => {
    const t = await makeTenant();
    const eventId = oid();
    const r = await awardPoints({ userId: t.student.id, ruleKey: 'attendance_verified', activityRef: `event:${eventId}`, eventId, reason: 'Verified check-in at the event' });
    expect(r.status).toBe('awarded');
    expect(r.points).toBe(10);
    const row = (await Achievement.findOne({ userId: t.student._id, kind: 'points' }))!;
    expect(row).toMatchObject({ ruleKey: 'attendance_verified', points: 10, sourceKey: `attendance_verified:event:${eventId}`, reason: 'Verified check-in at the event' });
    expect(String(row.collegeId)).toBe(String(t.college._id));
    expect(row.awardedAt).toBeInstanceOf(Date);
    expect((await User.findById(t.student._id))!.points).toBe(10);
  });

  it('never awards the same qualifying action twice (replay)', async () => {
    const t = await makeTenant();
    const input = { userId: t.student.id, ruleKey: 'event_completion' as const, activityRef: `event:${oid()}` };
    expect((await awardPoints(input)).status).toBe('awarded');
    expect((await awardPoints(input)).status).toBe('duplicate');
    expect((await awardPoints(input)).status).toBe('duplicate');
    expect(await Achievement.countDocuments({ userId: t.student._id, kind: 'points' })).toBe(1);
    expect((await User.findById(t.student._id))!.points).toBe(20);
  });

  it('awards exactly once under 25 concurrent requests for the same action', async () => {
    const t = await makeTenant();
    const input = { userId: t.student.id, ruleKey: 'attendance_verified' as const, activityRef: `event:${oid()}` };
    const results = await Promise.all(Array.from({ length: 25 }, () => awardPoints(input)));
    expect(results.filter((r) => r.status === 'awarded')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'duplicate')).toHaveLength(24);
    expect(await Achievement.countDocuments({ userId: t.student._id, kind: 'points' })).toBe(1);
    expect((await User.findById(t.student._id))!.points).toBe(10);
  });

  it('keeps the running total exact when many DIFFERENT actions race', async () => {
    const t = await makeTenant();
    await Promise.all(Array.from({ length: 15 }, () => awardPoints({ userId: t.student.id, ruleKey: 'attendance_verified', activityRef: `event:${oid()}` })));
    const [sum] = await Achievement.aggregate([{ $match: { userId: t.student._id, kind: 'points' } }, { $group: { _id: null, n: { $sum: '$points' } } }]);
    expect(sum.n).toBe(150);
    expect((await User.findById(t.student._id))!.points).toBe(150);
  });

  it('enforces a lifetime cap even when capped activities arrive in parallel', async () => {
    const t = await makeTenant();
    await patchRule(t.t.admin, 'career_interview_completed', { maxPerUser: 2 });
    const results = await Promise.all(Array.from({ length: 8 }, () => awardPoints({ userId: t.student.id, ruleKey: 'career_interview_completed', activityRef: `interview:${oid()}` })));
    expect(results.filter((r) => r.status === 'awarded')).toHaveLength(2);
    expect(results.filter((r) => r.status === 'capped')).toHaveLength(6);
    expect(await Achievement.countDocuments({ userId: t.student._id, ruleKey: 'career_interview_completed' })).toBe(2);
    expect((await User.findById(t.student._id))!.points).toBe(30);
  });

  it('only students with active accounts can earn points', async () => {
    const t = await makeTenant();
    for (const u of [t.organizer, t.admin, t.judge]) expect((await awardPoints({ userId: u.id, ruleKey: 'attendance_verified', activityRef: 'x' })).status).toBe('unsupported');
    const suspended = await makeUser({ role: 'student', collegeId: t.college._id, status: 'suspended' });
    expect((await awardPoints({ userId: suspended.id, ruleKey: 'attendance_verified', activityRef: 'x' })).status).toBe('unsupported');
    expect((await awardPoints({ userId: t.student.id, ruleKey: 'made_up' as any, activityRef: 'x' })).status).toBe('unsupported');
    expect(await Achievement.countDocuments({ userId: { $in: [t.student._id, t.organizer._id, t.admin._id, t.judge._id, suspended._id] } })).toBe(0);
  });

  it('has no endpoint through which a client can claim points', async () => {
    const t = await makeTenant();
    for (const [m, p] of [['post', '/me/award'], ['post', '/award'], ['post', '/points'], ['patch', '/me/points'], ['post', '/awards']] as const) {
      const res = await (request(app) as any)[m](`${API}/gamification${p}`).set(bearer(t.t.student)).send({ points: 9999, ruleKey: 'attendance_verified', activityRef: 'e' });
      expect([404, 405], `${m} ${p}`).toContain(res.status);
    }
    expect((await User.findById(t.student._id))!.points).toBe(0);
  });
});

describe('integration with attendance, certificates and career data', () => {
  it('awards attendance points when staff verify a check-in (real manual check-in API)', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    const reg = await (await import('../src/models')).Registration.findOne({ eventId: ev._id, userId: people[0]!.user._id });
    const res = await request(app).post(`${API}/attendance/events/${ev.id}/manual-check-in`).set(bearer(t.t.organizer)).send({ registrationId: reg!.id, reason: 'Student at the desk' });
    expect(res.status).toBe(200);
    // The attendance module runs its side effects in the background; wait for the award to land, then for the hook to settle.
    await vi.waitFor(async () => { expect(await Achievement.countDocuments({ userId: people[0]!.user._id, ruleKey: 'attendance_verified' })).toBe(1); }, { timeout: 5000 });
    await settleGamification();
    const award = (await Achievement.findOne({ userId: people[0]!.user._id, ruleKey: 'attendance_verified' }))!;
    expect(award).toBeTruthy();
    expect(String(award.eventId)).toBe(ev.id);
    expect((await User.findById(people[0]!.user._id))!.points).toBe(10);
    // a second request for the same event does not pay again
    await request(app).post(`${API}/attendance/events/${ev.id}/manual-check-in`).set(bearer(t.t.organizer)).send({ registrationId: reg!.id, reason: 'Again' });
    await new Promise((r) => setTimeout(r, 300));
    await settleGamification();
    expect(await Achievement.countDocuments({ userId: people[0]!.user._id, ruleKey: 'attendance_verified' })).toBe(1);
  });

  it('pays nothing for absent or excused records, or for registrations without attendance', async () => {
    const { t, ev, people } = await completedScenario(3);
    const s = await session(ev);
    await attend(ev, people[0]!.user, s, 'absent');
    await attend(ev, people[1]!.user, s, 'excused');
    for (const p of people) expect((await post(p.token, '/me/refresh')).body.data.awarded).toBe(0);
    expect(await Achievement.countDocuments({ kind: 'points', userId: { $in: people.map((p) => p.user._id) } })).toBe(0);
    expect(t.college).toBeTruthy();
  });

  it('refresh awards attendance, completion and certificate points once, then nothing', async () => {
    const { t, ev, people } = await completedScenario(1);
    await attend(ev, people[0]!.user, await session(ev));
    await issue(t.t.admin, ev.id, { type: 'participation', all: true });
    await settleGamification();
    const first = await post(people[0]!.token, '/me/refresh');
    expect(first.status).toBe(200);
    const total = (await Achievement.aggregate([{ $match: { userId: people[0]!.user._id, kind: 'points' } }, { $group: { _id: null, n: { $sum: '$points' } } }]))[0].n;
    expect(total).toBe(10 + 20 + 15); // attendance + completion + certificate
    const again = await post(people[0]!.token, '/me/refresh');
    expect(again.body.data).toMatchObject({ awarded: 0, points: 0 });
    expect((await User.findById(people[0]!.user._id))!.points).toBe(45);
  });

  it('refresh run 6 times in parallel still awards each thing exactly once', async () => {
    const { t, ev, people } = await completedScenario(1);
    await attend(ev, people[0]!.user, await session(ev));
    await issue(t.t.admin, ev.id, { type: 'participation', all: true });
    await settleGamification();
    await Promise.all(Array.from({ length: 6 }, () => post(people[0]!.token, '/me/refresh')));
    expect(await Achievement.countDocuments({ userId: people[0]!.user._id, kind: 'points' })).toBe(3);
    expect((await User.findById(people[0]!.user._id))!.points).toBe(45);
  });

  it('counts only a finished event with enough attendance as "completed"', async () => {
    const { ev, people } = await completedScenario(2);
    const s1 = await session(ev, 'Day 1'); await session(ev, 'Day 2'); await session(ev, 'Day 3'); await session(ev, 'Day 4');
    await attend(ev, people[0]!.user, s1); // 1 of 4 sessions = 25%
    await post(people[0]!.token, '/me/refresh');
    expect(await Achievement.countDocuments({ userId: people[0]!.user._id, ruleKey: 'attendance_verified' })).toBe(1);
    expect(await Achievement.countDocuments({ userId: people[0]!.user._id, ruleKey: 'event_completion' })).toBe(0);
  });

  it('awards completed Slice 6 career activities from their own records, capped, and ignores unfinished ones', async () => {
    const t = await makeTenant();
    const u = t.student._id;
    const resumeId = oid();
    for (let i = 0; i < 5; i++) await ResumeAnalysis.create({ userId: u, resumeId: oid(), status: 'completed', active: false, completedAt: new Date(Date.now() - (10 - i) * 1000) });
    await ResumeAnalysis.create({ userId: u, resumeId, status: 'failed', active: false });
    await InterviewSession.create({ userId: u, role: 'sde', type: 'technical', difficulty: 'beginner', status: 'completed', questionCount: 4, answeredCount: 3, completedAt: new Date() });
    await InterviewSession.create({ userId: u, role: 'sde', type: 'technical', difficulty: 'beginner', status: 'completed', questionCount: 4, answeredCount: 1, completedAt: new Date() }); // abandoned
    await InterviewSession.create({ userId: u, role: 'sde', type: 'hr', difficulty: 'beginner', status: 'active', questionCount: 4, answeredCount: 4 });
    await CareerRoadmap.create({ userId: u, targetRole: 'sde', durationWeeks: 4, hoursPerWeek: 5, status: 'archived' });
    await CareerRoadmap.create({ userId: u, targetRole: 'sde', durationWeeks: 6, hoursPerWeek: 5 });
    await JobMatch.create({ userId: u, jobId: oid(), resumeId: oid(), status: 'queued', active: true });
    const res = await post(t.t.student, '/me/refresh');
    expect(res.body.data.byRule).toEqual({ career_resume_analysis: 3, career_interview_completed: 1, career_roadmap_created: 1 });
    expect(res.body.data.points).toBe(3 * 10 + 15 + 10);
    expect((await post(t.t.student, '/me/refresh')).body.data.awarded).toBe(0);
  });

  it('keeps a reissued certificate from paying twice', async () => {
    const { t, ev, people } = await completedScenario(1);
    await attend(ev, people[0]!.user, await session(ev));
    await issue(t.t.admin, ev.id, { type: 'participation', all: true });
    await settleGamification();
    const cert = (await (await import('../src/models')).Certificate.findOne({ userId: people[0]!.user._id }))!;
    await request(app).post(`${API}/certificates/${cert.id}/reissue`).set(bearer(t.t.admin)).send({ reason: 'Layout fix please' });
    await settleGamification();
    expect(await Achievement.countDocuments({ userId: people[0]!.user._id, ruleKey: 'certificate_earned' })).toBe(1);
  });

  it('lets an organiser backfill an event, scoped to events they manage', async () => {
    const { t, ev, people } = await completedScenario(2);
    const s = await session(ev);
    for (const p of people) await attend(ev, p.user, s);
    const res = await post(t.t.organizer, `/events/${ev.id}/sync`);
    expect(res.status).toBe(200);
    expect(res.body.data.byRule).toEqual({ attendance_verified: 2, event_completion: 2 });
    expect((await post(t.t.organizer, `/events/${ev.id}/sync`)).body.data.awarded).toBe(0);
    const other = await makeTenant();
    expect((await post(other.t.admin, `/events/${ev.id}/sync`)).status).toBe(404);
    expect((await post(t.t.student, `/events/${ev.id}/sync`)).status).toBe(403);
  });
});

describe('badges and achievements', () => {
  it('awards a badge only when its criteria are met, records when and why, and notifies once', async () => {
    const t = await makeTenant();
    for (let i = 0; i < 9; i++) await awardPoints({ userId: t.student.id, ruleKey: 'attendance_verified', activityRef: `event:${oid()}` });
    // 9 events = 90 points: "Point Collector" (100) is not yet earned, "Regular" counts attendance records which do not exist
    expect((await Achievement.find({ userId: t.student._id, kind: 'badge' })).map((b) => b.badge)).toEqual([]);
    const r = await awardPoints({ userId: t.student.id, ruleKey: 'attendance_verified', activityRef: `event:${oid()}` });
    expect(r.newBadges.map((b: any) => b.badge)).toEqual(['point-collector']);
    const badge = (await Achievement.findOne({ userId: t.student._id, kind: 'badge' }))!;
    expect(badge).toMatchObject({ badge: 'point-collector', title: 'Point Collector', points: 0 });
    expect(badge.reason).toMatch(/Earn 100 points — reached 100/);
    expect(badge.awardedAt).toBeInstanceOf(Date);
    expect(await Notification.countDocuments({ userId: t.student._id, type: 'achievement_earned' })).toBe(1);
    expect(await AuditLog.countDocuments({ action: 'gamification.badge.awarded', collegeId: t.college._id })).toBe(1);
    await awardPoints({ userId: t.student.id, ruleKey: 'attendance_verified', activityRef: `event:${oid()}` });
    expect(await Achievement.countDocuments({ userId: t.student._id, kind: 'badge' })).toBe(1); // never twice
  });

  it('evaluates badges idempotently under concurrency', async () => {
    const t = await makeTenant();
    await Achievement.create({ userId: t.student._id, collegeId: t.college._id, kind: 'points', ruleKey: 'attendance_verified', title: 'x', points: 600, sourceKey: 'seed:1' });
    const runs = await Promise.all(Array.from({ length: 10 }, () => evaluateBadges(t.student.id, String(t.college._id))));
    expect(runs.flat().length).toBe(2); // point-collector + centurion, each exactly once
    expect(await Achievement.countDocuments({ userId: t.student._id, kind: 'badge' })).toBe(2);
    expect(await Notification.countDocuments({ userId: t.student._id, type: 'achievement_earned' })).toBe(2);
  });

  it('uses verified attendance and certificate data for event and certificate badges', async () => {
    const { t, ev, people } = await completedScenario(1);
    await attend(ev, people[0]!.user, await session(ev));
    await issue(t.t.admin, ev.id, { type: 'participation', all: true });
    await settleGamification();
    await post(people[0]!.token, '/me/refresh');
    const got = (await Achievement.find({ userId: people[0]!.user._id, kind: 'badge' })).map((b) => b.badge).sort();
    expect(got).toEqual(['certified', 'first-steps']);
  });

  it('builds the student profile: totals, earned badges, and progress towards the others', async () => {
    const { ev, people } = await completedScenario(1);
    await attend(ev, people[0]!.user, await session(ev));
    await post(people[0]!.token, '/me/refresh');
    const p = (await profile(people[0]!.token)).body.data;
    expect(p.totalPoints).toBe(30);
    expect(p.rank).toEqual({ rank: 1, of: 1 });
    expect(p.badges.map((b: any) => b.key)).toEqual(['first-steps']);
    expect(p.badges[0]).toMatchObject({ name: 'First Steps', icon: 'calendar-check' });
    const centurion = p.progress.find((x: any) => x.key === 'centurion');
    expect(centurion).toMatchObject({ current: 30, threshold: 500, percent: 6 });
    const regular = p.progress.find((x: any) => x.key === 'regular');
    expect(regular).toMatchObject({ current: 1, threshold: 5, percent: 20 });
    expect(p.progress.some((x: any) => x.key === 'first-steps')).toBe(false);
    expect(p.rules.find((r: any) => r.key === 'attendance_verified').description).toMatch(/Once per event/);
  });

  it('lists history newest first with pagination and kind filter', async () => {
    const t = await makeTenant();
    for (let i = 0; i < 7; i++) await awardPoints({ userId: t.student.id, ruleKey: 'attendance_verified', activityRef: `event:${oid()}`, awardedAt: new Date(Date.now() - i * 60_000) });
    const get = (qs: string) => request(app).get(`${API}/gamification/me/history${qs}`).set(bearer(t.t.student));
    const page1 = await get('?limit=3');
    expect(page1.body.data).toHaveLength(3);
    expect(page1.body.meta).toMatchObject({ total: 7, totalPages: 3 });
    const times = page1.body.data.map((a: any) => +new Date(a.awardedAt));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect((await get('?kind=badge')).body.data.every((a: any) => a.kind === 'badge')).toBe(true);
    expect((await get('?kind=bogus')).status).toBe(400);
    const other = await makeStudent((t.college as any)._id);
    expect((await request(app).get(`${API}/gamification/me/history`).set(bearer(other.token))).body.data).toHaveLength(0); // own data only
  });

  it('lets an admin create, edit, deactivate badges with validation, tenant isolation and audit', async () => {
    const t = await makeTenant(); const other = await makeTenant();
    const create = (token: string, body: Record<string, unknown>) => request(app).post(`${API}/gamification/badges`).set(bearer(token)).send(body);
    const good = { name: 'Interview Pro', description: 'Completed three mock interviews.', icon: 'rocket', criteria: { metric: 'activity_count', threshold: 3, ruleKey: 'career_interview_completed' } };
    expect((await create(t.t.student, good)).status).toBe(403);
    expect((await create(t.t.organizer, good)).status).toBe(403);
    const made = await create(t.t.admin, good);
    expect(made.status).toBe(201);
    expect(made.body.data).toMatchObject({ key: 'interview-pro', active: true, criteriaText: expect.stringContaining('3 times'), isDefault: false });
    expect((await create(t.t.admin, good)).status).toBe(409);
    for (const bad of [
      { ...good, name: 'A' }, { ...good, icon: 'skull' }, { ...good, criteria: { metric: 'activity_count', threshold: 3 } },
      { ...good, criteria: { metric: 'total_points', threshold: 10, ruleKey: 'attendance_verified' } }, { ...good, criteria: { metric: 'total_points', threshold: 0 } },
      { ...good, criteria: { metric: 'hacking', threshold: 1 } }, { ...good, name: 'Other', extra: 1 },
    ]) expect((await create(t.t.admin, bad)).status, JSON.stringify(bad)).toBe(400);
    const id = made.body.data.id;
    const upd = await request(app).patch(`${API}/gamification/badges/${id}`).set(bearer(t.t.admin)).send({ active: false });
    expect(upd.body.data.active).toBe(false);
    expect((await AuditLog.findOne({ action: 'gamification.badge.deactivate' }))!.entityId).toBe(id);
    expect((await request(app).patch(`${API}/gamification/badges/${id}`).set(bearer(other.t.admin)).send({ name: 'Hijacked' })).status).toBe(404);
    expect((await request(app).patch(`${API}/gamification/badges/${id}`).set(bearer(t.t.admin)).send({})).status).toBe(400);
    expect((await BadgeDefinition.findById(id))!.name).toBe('Interview Pro');
    const studentView = await request(app).get(`${API}/gamification/badges`).set(bearer(t.t.student));
    expect(studentView.body.data.some((b: any) => b.key === 'interview-pro')).toBe(false); // inactive badges hidden
    const adminView = await request(app).get(`${API}/gamification/badges?all=true`).set(bearer(t.t.admin));
    expect(adminView.body.data.find((b: any) => b.key === 'interview-pro')).toMatchObject({ active: false, awardedCount: 0 });
    expect(await AuditLog.countDocuments({ action: 'gamification.badge.create', collegeId: t.college._id })).toBe(1);
  });

  it('does not award deactivated badges, and an activity-count badge counts only its own rule', async () => {
    const t = await makeTenant();
    await BadgeDefinition.updateMany({ collegeId: t.college._id }, { $set: { active: false } }).catch(() => undefined);
    await request(app).get(`${API}/gamification/badges`).set(bearer(t.t.admin)); // seeds the defaults
    await BadgeDefinition.updateMany({ collegeId: t.college._id, key: 'career-ready' }, { $set: { active: false } });
    await awardPoints({ userId: t.student.id, ruleKey: 'career_resume_analysis', activityRef: 'a1' });
    expect(await Achievement.countDocuments({ userId: t.student._id, kind: 'badge', badge: 'career-ready' })).toBe(0);
    await BadgeDefinition.updateOne({ collegeId: t.college._id, key: 'career-ready' }, { $set: { active: true } });
    await awardPoints({ userId: t.student.id, ruleKey: 'career_job_match', activityRef: 'j1' }); // a different rule must not satisfy it
    expect(await Achievement.countDocuments({ userId: t.student._id, kind: 'badge', badge: 'career-ready' })).toBe(1); // resume_analysis already counted
  });

  it('caps the number of badges per college', async () => {
    const t = await makeTenant();
    await request(app).get(`${API}/gamification/badges`).set(bearer(t.t.admin));
    const have = await BadgeDefinition.countDocuments({ collegeId: t.college._id });
    await BadgeDefinition.insertMany(Array.from({ length: 50 - have }, (_, i) => ({ collegeId: t.college._id, key: `fill-${i}`, name: `Fill ${i}`, description: 'filler', criteria: { metric: 'total_points', threshold: 99999 } })));
    const res = await request(app).post(`${API}/gamification/badges`).set(bearer(t.t.admin)).send({ name: 'One too many', description: 'No room left', criteria: { metric: 'total_points', threshold: 5 } });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BADGE_LIMIT');
  });
});

describe('award history and reports (admin)', () => {
  it('lists the college award history with filters, names, pagination — never another college’s', async () => {
    const A = await makeTenant(); const B = await makeTenant();
    const s2 = await makeStudent(A.college._id);
    await awardPoints({ userId: A.student.id, ruleKey: 'attendance_verified', activityRef: 'e1' });
    await awardPoints({ userId: A.student.id, ruleKey: 'event_completion', activityRef: 'e1' });
    await awardPoints({ userId: s2.user.id, ruleKey: 'attendance_verified', activityRef: 'e2' });
    await awardPoints({ userId: B.student.id, ruleKey: 'attendance_verified', activityRef: 'e1' });
    const get = (qs: string, token = A.t.admin) => request(app).get(`${API}/gamification/awards${qs}`).set(bearer(token));
    const all = await get('');
    expect(all.body.meta.total).toBe(3);
    expect(all.body.data.every((a: any) => a.student && a.student.name)).toBe(true);
    expect(JSON.stringify(all.body)).not.toContain('@test.example'); // no e-mail addresses
    expect((await get('?ruleKey=event_completion')).body.data).toHaveLength(1);
    expect((await get(`?q=${encodeURIComponent(s2.user.name.slice(0, 6))}`)).body.data).toHaveLength(1);
    expect((await get(`?userId=${B.student.id}`)).body.data).toHaveLength(0);
    expect((await get('?limit=2&page=2')).body.data).toHaveLength(1);
    expect((await get('', A.t.student)).status).toBe(403);
    expect((await get('', A.t.organizer)).status).toBe(403);
    expect((await get('?ruleKey=nope')).status).toBe(400);
  });

  it('reports totals, activity per rule and badges for the college only', async () => {
    const A = await makeTenant(); const B = await makeTenant();
    await awardPoints({ userId: A.student.id, ruleKey: 'attendance_verified', activityRef: 'e1' });
    await awardPoints({ userId: A.student.id, ruleKey: 'career_resume_analysis', activityRef: 'r1' });
    await awardPoints({ userId: B.student.id, ruleKey: 'attendance_verified', activityRef: 'e1' });
    const rep = (await request(app).get(`${API}/gamification/reports/summary`).set(bearer(A.t.admin))).body.data;
    expect(rep.totals).toMatchObject({ pointsAwarded: 20, awards: 2, activeStudents: 1, students: 1 });
    expect(rep.byRule.map((r: any) => r.ruleKey).sort()).toEqual(['attendance_verified', 'career_resume_analysis']);
    expect(rep.badges.map((b: any) => b.key)).toContain('career-ready');
    expect((await request(app).get(`${API}/gamification/reports/summary`).set(bearer(A.t.student))).status).toBe(403);
  });
});

describe('access control', () => {
  it('requires authentication everywhere and gives every role only its own surface', async () => {
    const t = await makeTenant();
    for (const p of ['/me/profile', '/me/history', '/rules', '/badges', '/awards', '/reports/summary', '/leaderboard']) expect((await request(app).get(`${API}/gamification${p}`)).status, p).toBe(401);
    for (const p of ['/me/profile', '/me/history']) { expect((await request(app).get(`${API}/gamification${p}`).set(bearer(t.t.admin))).status, p).toBe(403); expect((await request(app).get(`${API}/gamification${p}`).set(bearer(t.t.organizer))).status).toBe(403); }
    expect((await post(t.t.admin, '/me/refresh')).status).toBe(403);
    const ext = await makeStudent(null);
    const p = await profile(ext.token);
    expect(p.status).toBe(200);
    expect(p.body.data).toMatchObject({ hasCollege: false, rank: null, badges: [], progress: [] });
    void tokenFor;
  });
});
