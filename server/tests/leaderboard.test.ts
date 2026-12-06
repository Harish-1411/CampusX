import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { Achievement, Registration, User } from '../src/models';
import { API, app, bearer, makeEvent, makeStudent, makeTenant, makeUser, register, tokenFor } from './slice7.helpers';

const MIN = 60_000;
/** Writes ledger rows directly so ranking can be tested independently of the award rules. */
async function give(user: any, points: number, o: { at?: Date; eventId?: unknown; n?: number } = {}) {
  await Achievement.create({
    userId: user._id, collegeId: user.collegeId ?? null, kind: 'points', ruleKey: 'attendance_verified', title: 'seed', points,
    sourceKey: `seed:${new mongoose.Types.ObjectId()}`, awardedAt: o.at ?? new Date(), eventId: o.eventId ?? null,
  });
}
const board = (token: string, qs = '') => request(app).get(`${API}/gamification/leaderboard${qs}`).set(bearer(token));
const names = (res: request.Response) => res.body.data.map((e: any) => e.name);

async function college(n: number) {
  const t = await makeTenant();
  const students = [] as { user: any; token: string }[];
  for (let i = 0; i < n; i++) students.push(await makeStudent(t.college._id));
  return { t, students };
}

describe('leaderboard ranking', () => {
  it('ranks by points with standard competition ranks (1, 2, 2, 4) and flags the viewer', async () => {
    const { students: s } = await college(5);
    const t0 = Date.now();
    await give(s[0]!.user, 50, { at: new Date(t0 - 4 * MIN) });
    await give(s[1]!.user, 40, { at: new Date(t0 - 3 * MIN) });
    await give(s[2]!.user, 40, { at: new Date(t0 - 2 * MIN) });
    await give(s[3]!.user, 10, { at: new Date(t0 - MIN) });
    const res = await board(s[1]!.token);
    expect(res.status).toBe(200);
    expect(res.body.data.map((e: any) => [e.rank, e.points])).toEqual([[1, 50], [2, 40], [2, 40], [4, 10]]);
    expect(res.body.data.filter((e: any) => e.isMe)).toHaveLength(1);
    expect(res.body.data[1].isMe).toBe(true);
    expect(res.body.meta.total).toBe(4); // s[4] has no points and is not listed
  });

  it('orders ties deterministically: whoever reached the total first, then by id — identical on every call', async () => {
    const { students: s } = await college(4);
    const t0 = Date.now();
    await give(s[2]!.user, 30, { at: new Date(t0 - 3 * MIN) });
    await give(s[0]!.user, 30, { at: new Date(t0 - 2 * MIN) });
    await give(s[1]!.user, 30, { at: new Date(t0 - MIN) });
    await give(s[3]!.user, 30, { at: new Date(t0 - MIN) }); // exact same time as s[1]: falls back to id
    const expected = [s[2]!, s[0]!, ...[s[1]!, s[3]!].sort((a, b) => String(a.user._id).localeCompare(String(b.user._id)))].map((x) => x.user.name);
    const runs = await Promise.all([1, 2, 3].map(() => board(s[0]!.token)));
    for (const r of runs) { expect(names(r)).toEqual(expected); expect(r.body.data.every((e: any) => e.rank === 1)).toBe(true); }
  });

  it('sums all awards of a student and ignores zero-point rows (badges)', async () => {
    const { students: s } = await college(2);
    await give(s[0]!.user, 10); await give(s[0]!.user, 15); await give(s[1]!.user, 20);
    await Achievement.create({ userId: s[1]!.user._id, collegeId: s[1]!.user.collegeId, kind: 'badge', badge: 'x', title: 'Badge', points: 0, sourceKey: 'badge:x' });
    const res = await board(s[0]!.token);
    expect(res.body.data.map((e: any) => [e.points, e.awards])).toEqual([[25, 2], [20, 1]]);
  });

  it('paginates consistently and always reports the viewer’s own row', async () => {
    const { students: s } = await college(7);
    for (let i = 0; i < 7; i++) await give(s[i]!.user, 70 - i * 10);
    const p1 = await board(s[6]!.token, '?limit=3&page=1');
    const p2 = await board(s[6]!.token, '?limit=3&page=2');
    const p3 = await board(s[6]!.token, '?limit=3&page=3');
    expect(p1.body.data.map((e: any) => e.rank)).toEqual([1, 2, 3]);
    expect(p2.body.data.map((e: any) => e.rank)).toEqual([4, 5, 6]);
    expect(p3.body.data.map((e: any) => e.rank)).toEqual([7]);
    expect(p1.body.meta).toMatchObject({ total: 7, totalPages: 3, limit: 3 });
    expect(p1.body.data.some((e: any) => e.isMe)).toBe(false);
    expect(p1.body.me).toMatchObject({ rank: 7, points: 10, isMe: true });
    expect((await board(s[0]!.token, '?limit=500')).status).toBe(400);
    expect((await board(s[0]!.token, '?page=0')).status).toBe(400);
    expect((await board(s[0]!.token, '?page=99')).body.data).toEqual([]);
  });

  it('is empty (not an error) before anyone has points', async () => {
    const { students: s } = await college(1);
    const res = await board(s[0]!.token);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.me).toBeNull();
  });

  it('leaves out suspended accounts', async () => {
    const { students: s } = await college(2);
    await give(s[0]!.user, 90); await give(s[1]!.user, 10);
    await User.updateOne({ _id: s[0]!.user._id }, { $set: { status: 'suspended' } });
    const res = await board(s[1]!.token);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].points).toBe(10);
  });
});

describe('leaderboard periods', () => {
  it('monthly counts only awards inside the (UTC) calendar month and defaults to the current month', async () => {
    const { students: s } = await college(3);
    const now = new Date();
    const thisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 12));
    const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15));
    await give(s[0]!.user, 100, { at: lastMonth });
    await give(s[0]!.user, 5, { at: thisMonth });
    await give(s[1]!.user, 30, { at: thisMonth });
    const cur = await board(s[0]!.token, '?period=monthly');
    expect(cur.body.data.map((e: any) => e.points)).toEqual([30, 5]);
    expect(cur.body.label).toBe(`${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`);
    const last = `${lastMonth.getUTCFullYear()}-${String(lastMonth.getUTCMonth() + 1).padStart(2, '0')}`;
    const prev = await board(s[0]!.token, `?period=monthly&month=${last}`);
    expect(prev.body.data.map((e: any) => e.points)).toEqual([100]);
    const all = await board(s[0]!.token, '?period=all_time');
    expect(all.body.data.map((e: any) => e.points)).toEqual([105, 30]);
    expect((await board(s[0]!.token, '?period=monthly&month=2026-13')).status).toBe(400);
    expect((await board(s[0]!.token, '?period=yearly')).status).toBe(400);
  });

  it('month boundaries are exact', async () => {
    const { students: s } = await college(2);
    await give(s[0]!.user, 10, { at: new Date('2026-03-31T23:59:59.999Z') });
    await give(s[1]!.user, 10, { at: new Date('2026-04-01T00:00:00.000Z') });
    const march = await board(s[0]!.token, '?period=monthly&month=2026-03');
    const april = await board(s[0]!.token, '?period=monthly&month=2026-04');
    expect(march.body.data).toHaveLength(1); expect(march.body.data[0].isMe).toBe(true);
    expect(april.body.data).toHaveLength(1); expect(april.body.data[0].isMe).toBe(false);
  });

  it('event leaderboards rank only points earned at that event and are limited to its participants and managers', async () => {
    const A = await college(3);
    const ev = await makeEvent(A.t, { status: 'completed' });
    const ev2 = await makeEvent(A.t, { status: 'completed' });
    for (const s of A.students.slice(0, 2)) await Registration.create({ collegeId: ev.collegeId, eventId: ev._id, userId: s.user._id, status: 'confirmed' });
    await give(A.students[0]!.user, 10, { eventId: ev._id }); await give(A.students[0]!.user, 20, { eventId: ev._id });
    await give(A.students[1]!.user, 50, { eventId: ev._id }); await give(A.students[1]!.user, 500, { eventId: ev2._id });
    const qs = `?period=event&eventId=${ev.id}`;
    const asParticipant = await board(A.students[0]!.token, qs);
    expect(asParticipant.status).toBe(200);
    expect(asParticipant.body.data.map((e: any) => [e.rank, e.points])).toEqual([[1, 50], [2, 30]]);
    expect(asParticipant.body.label).toBe(ev.title);
    expect((await board(A.t.t.organizer, qs)).status).toBe(200);
    expect((await board(A.t.t.admin, qs)).status).toBe(200);
    expect((await board(await tokenFor(await makeUser({ role: 'super_admin' })), qs)).status).toBe(200);
    // not a participant / other college / unassigned organiser / unknown
    expect((await board(A.students[2]!.token, qs)).status).toBe(404);
    const B = await makeTenant();
    expect((await board(B.t.admin, qs)).status).toBe(404);
    expect((await board(B.t.student, qs)).status).toBe(404);
    expect((await board(await tokenFor(await makeUser({ role: 'organizer', collegeId: A.t.college._id })), qs)).status).toBe(404);
    expect((await board(A.t.t.admin, '?period=event')).status).toBe(400);
    expect((await board(A.t.t.admin, `?period=event&eventId=${new mongoose.Types.ObjectId()}`)).status).toBe(404);
  });

  it('event leaderboards include students from other colleges who took part, with privacy applied', async () => {
    const A = await college(1);
    const B = await college(1);
    const ev = await makeEvent(A.t, { status: 'completed' });
    await Registration.create({ collegeId: ev.collegeId, eventId: ev._id, userId: A.students[0]!.user._id, status: 'confirmed' });
    await Registration.create({ collegeId: ev.collegeId, eventId: ev._id, userId: B.students[0]!.user._id, participantCollegeId: B.t.college._id, status: 'confirmed' });
    await give(A.students[0]!.user, 10, { eventId: ev._id }); await give(B.students[0]!.user, 20, { eventId: ev._id });
    const res = await board(A.students[0]!.token, `?period=event&eventId=${ev.id}`);
    expect(res.body.data.map((e: any) => [e.name === B.students[0]!.user.name, e.college])).toEqual([[true, B.t.college.name], [false, A.t.college.name]]);
    await User.updateOne({ _id: B.students[0]!.user._id }, { $set: { leaderboardVisibility: 'anonymous' } });
    const hidden = await board(A.students[0]!.token, `?period=event&eventId=${ev.id}`);
    expect(hidden.body.data[0]).toMatchObject({ name: 'Anonymous student', college: null, department: null });
    expect(JSON.stringify(hidden.body)).not.toContain(B.t.college.name);
  });
});

describe('leaderboard privacy', () => {
  it('masks students who chose to be anonymous from other students but not from themselves or staff', async () => {
    const { t, students: s } = await college(3);
    await give(s[0]!.user, 30); await give(s[1]!.user, 20); await give(s[2]!.user, 10);
    await request(app).patch(`${API}/gamification/me/settings`).set(bearer(s[0]!.token)).send({ leaderboardVisibility: 'anonymous' });
    const peer = await board(s[1]!.token);
    expect(peer.body.data[0]).toMatchObject({ rank: 1, points: 30, name: 'Anonymous student', department: null, anonymous: true, isMe: false });
    expect(peer.body.data[0].userId).toBeUndefined();
    expect(JSON.stringify(peer.body)).not.toContain(s[0]!.user.name);
    const self = await board(s[0]!.token);
    expect(self.body.data[0]).toMatchObject({ name: s[0]!.user.name, isMe: true, anonymous: true });
    const staff = await board(t.t.admin);
    expect(staff.body.data[0]).toMatchObject({ name: s[0]!.user.name, anonymous: true });
    expect((await board(t.t.organizer)).body.data[0].name).toBe(s[0]!.user.name);
  });

  it('never exposes e-mail addresses, roll numbers, phone numbers or internal ids to students', async () => {
    const { students: s } = await college(2);
    await User.updateOne({ _id: s[1]!.user._id }, { $set: { rollNumber: 'CS21B042', phone: '9876543210' } });
    await give(s[0]!.user, 5); await give(s[1]!.user, 9);
    const text = JSON.stringify((await board(s[0]!.token)).body);
    for (const secret of ['@test.example', 'CS21B042', '9876543210', String(s[1]!.user._id), 'passwordHash', 'email']) expect(text, secret).not.toContain(secret);
  });

  it('lets a student change their own visibility only, with validation', async () => {
    const { students: s } = await college(1);
    const patch = (body: Record<string, unknown>) => request(app).patch(`${API}/gamification/me/settings`).set(bearer(s[0]!.token)).send(body);
    expect((await patch({ leaderboardVisibility: 'anonymous' })).body.data.leaderboardVisibility).toBe('anonymous');
    expect((await User.findById(s[0]!.user._id))!.leaderboardVisibility).toBe('anonymous');
    expect((await patch({ leaderboardVisibility: 'public' })).status).toBe(400);
    expect((await patch({ leaderboardVisibility: 'visible', points: 99999 })).status).toBe(400);
    expect((await User.findById(s[0]!.user._id))!.points).toBe(0);
  });
});

describe('leaderboard tenant isolation', () => {
  it('shows a college only its own students; a forged collegeId from a student is ignored', async () => {
    const A = await college(2); const B = await college(2);
    await give(A.students[0]!.user, 10); await give(A.students[1]!.user, 20);
    await give(B.students[0]!.user, 999); await give(B.students[1]!.user, 998);
    const a = await board(A.students[0]!.token);
    expect(a.body.data.map((e: any) => e.points)).toEqual([20, 10]);
    const forged = await board(A.students[0]!.token, `?collegeId=${B.t.college.id}`);
    expect(forged.body.data.map((e: any) => e.points)).toEqual([20, 10]);
    expect((await board(A.t.t.admin, `?collegeId=${B.t.college.id}`)).body.data.map((e: any) => e.points)).toEqual([20, 10]);
    expect((await board(B.t.t.organizer)).body.data.map((e: any) => e.points)).toEqual([999, 998]);
  });

  it('lets a platform admin view one chosen college, and requires the choice', async () => {
    const A = await college(1);
    await give(A.students[0]!.user, 7);
    const sa = await tokenFor(await makeUser({ role: 'super_admin' }));
    expect((await board(sa)).status).toBe(400);
    const res = await board(sa, `?collegeId=${A.t.college.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data[0].points).toBe(7);
  });

  it('gives students without a college no leaderboard, and does not rank them in anyone else’s', async () => {
    const A = await college(1);
    const ext = await makeStudent(null);
    await give(ext.user, 500); await give(A.students[0]!.user, 5);
    expect((await board(ext.token)).body.data).toEqual([]);
    expect((await board(A.students[0]!.token)).body.data.map((e: any) => e.points)).toEqual([5]);
  });

  it('keeps students who moved colleges on their current college’s board only', async () => {
    const A = await college(1); const B = await college(1);
    await give(A.students[0]!.user, 40);
    await User.updateOne({ _id: A.students[0]!.user._id }, { $set: { collegeId: B.t.college._id } });
    expect((await board(A.t.t.admin)).body.data).toEqual([]);
    expect((await board(B.t.t.admin)).body.data).toHaveLength(1);
  });

  it('requires sign-in and a role with leaderboard access', async () => {
    const A = await college(1);
    expect((await request(app).get(`${API}/gamification/leaderboard`)).status).toBe(401);
    expect((await board(A.t.t.judge)).status).toBe(403);
    expect((await board(A.t.t.organizer)).status).toBe(200);
    void register;
  });
});
