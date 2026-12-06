import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { AuditLog, Event, Notification, Registration, Team } from '../src/models';
import { outbox } from '../src/utils/mailer';
import { API, app, bearer, makeEvent, makeStudent, makeStudents, makeTenant, makeUser, registerFor, tokenFor, type Tenant } from './helpers';

let A: Tenant;
let B: Tenant;
beforeAll(async () => {
  A = await makeTenant();
  B = await makeTenant();
});

type S = Awaited<ReturnType<typeof makeStudent>>;
const teamEvent = (o: Record<string, unknown> = {}) => makeEvent(A, { participationType: 'team', teamSize: { min: 2, max: 3 }, ...o });
const post = (token: string, path: string, body: object = {}) => request(app).post(`${API}${path}`).set(bearer(token)).send(body);
const createTeam = (s: S, eventId: unknown, name = `Team ${Math.random().toString(36).slice(2, 8)}`) => post(s.token, '/teams', { eventId: String(eventId), name });
const join = (s: S, code: string) => post(s.token, '/teams/join', { code });
const mineTeams = (s: { token: string }) => request(app).get(`${API}/teams`).set(bearer(s.token));
const counts = async (id: string) => {
  const e = (await Event.findById(id))!;
  return { confirmed: e.confirmedCount, waitlisted: e.waitlistCount };
};

describe('creating a team', () => {
  it('registers the leader, returns the join code to the leader, and starts as "forming"', async () => {
    const e = await teamEvent();
    const leader = await makeStudent(A.college._id);
    const res = await createTeam(leader, e.id, 'Byte Force');
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'Byte Force', status: 'forming', isLeader: true, acceptedCount: 1, myStatus: 'accepted' });
    expect(res.body.data.joinCode).toMatch(/^[A-Z2-9]{8}$/);
    const reg = await Registration.findOne({ eventId: e._id, userId: leader.user._id });
    expect(reg).toMatchObject({ status: 'confirmed' });
    expect(String(reg!.teamId)).toBe(res.body.data.id);
    expect(await counts(e.id)).toEqual({ confirmed: 1, waitlisted: 0 });
    expect(await AuditLog.findOne({ action: 'team.create', entityId: res.body.data.id })).toBeTruthy();
  });

  it('is only for team events, eligible students, and unique team names', async () => {
    const solo = await makeEvent(A);
    const e = await teamEvent();
    const [s1, s2, foreign] = [await makeStudent(A.college._id), await makeStudent(A.college._id), await makeStudent(B.college._id)];
    const notTeam = await createTeam(s1, solo.id);
    expect(notTeam.status).toBe(400);
    expect(notTeam.body.error.details).toMatchObject({ code: 'NOT_A_TEAM_EVENT' });
    expect((await createTeam(foreign, e.id)).status).toBe(403);
    expect((await post(A.t.organizer, '/teams', { eventId: e.id, name: 'Nope' })).status).toBe(403);

    expect((await createTeam(s1, e.id, 'Alpha Squad')).status).toBe(201);
    const dup = await createTeam(s2, e.id, 'ALPHA squad');
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('TEAM_NAME_TAKEN');
    expect(await Registration.countDocuments({ eventId: e._id, userId: s2.user._id })).toBe(0); // rolled back
    expect(await counts(e.id)).toEqual({ confirmed: 1, waitlisted: 0 });
    const other = await teamEvent();
    expect((await createTeam(s2, other.id, 'Alpha Squad')).status).toBe(201); // same name, other event
  });

  it('cannot create a second team (or register again) for the same event', async () => {
    const e = await teamEvent();
    const s = await makeStudent(A.college._id);
    expect((await createTeam(s, e.id)).status).toBe(201);
    const again = await createTeam(s, e.id);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_REGISTERED');
    expect(await Team.countDocuments({ eventId: e._id })).toBe(1);
  });

  it('validates its input strictly', async () => {
    const e = await teamEvent();
    const s = await makeStudent(A.college._id);
    for (const body of [{}, { eventId: e.id }, { eventId: e.id, name: 'x' }, { eventId: e.id, name: 'Valid Name', leaderId: 'x' }, { eventId: e.id, name: 'Valid Name', status: 'ready' }]) {
      expect((await post(s.token, '/teams', body)).status).toBe(400);
    }
  });

  it('a leader creating a team in a full event is waitlisted', async () => {
    const e = await teamEvent({ capacity: 1 });
    const [l1, l2] = await makeStudents(2, A.college._id);
    expect((await createTeam(l1, e.id)).status).toBe(201);
    const second = await createTeam(l2, e.id);
    expect(second.status).toBe(201);
    expect((await Registration.findOne({ eventId: e._id, userId: l2.user._id }))!.status).toBe('waitlisted');
  });
});

describe('joining with a code', () => {
  it('registers the joiner, flips the team to "ready" and respects the maximum size', async () => {
    const e = await teamEvent({ teamSize: { min: 2, max: 3 } });
    const [leader, m2, m3, m4] = await makeStudents(4, A.college._id);
    const t = (await createTeam(leader, e.id)).body.data;
    const j2 = await join(m2, t.joinCode.toLowerCase()); // case-insensitive
    expect(j2.status).toBe(200);
    expect(j2.body.data).toMatchObject({ outcome: 'confirmed', team: { status: 'ready', acceptedCount: 2 } });
    expect((await Registration.findOne({ eventId: e._id, userId: m2.user._id }))!.status).toBe('confirmed');
    expect((await join(m3, t.joinCode)).status).toBe(200);
    const full = await join(m4, t.joinCode);
    expect(full.status).toBe(409);
    expect(full.body.error.code).toBe('TEAM_FULL');
    expect(await Registration.countDocuments({ eventId: e._id, userId: m4.user._id })).toBe(0);
    expect(await counts(e.id)).toEqual({ confirmed: 3, waitlisted: 0 });
  });

  it('rejects wrong codes, double joins, people already registered elsewhere and ineligible students', async () => {
    const e = await teamEvent();
    const [l1, l2, m, foreign] = [await makeStudent(A.college._id), await makeStudent(A.college._id), await makeStudent(A.college._id), await makeStudent(B.college._id)];
    const t1 = (await createTeam(l1, e.id)).body.data;
    const t2 = (await createTeam(l2, e.id)).body.data;
    expect((await join(m, 'NOSUCHCD')).status).toBe(404);
    expect((await join(m, t1.joinCode)).status).toBe(200);
    expect((await join(m, t1.joinCode)).body.error.code).toBe('ALREADY_MEMBER');
    expect((await join(m, t2.joinCode)).body.error.code).toBe('ALREADY_REGISTERED'); // one team per event
    expect((await join(foreign, t1.joinCode)).status).toBe(403);
    expect((await post(A.t.organizer, '/teams/join', { code: t1.joinCode })).status).toBe(403);
  });

  it('puts joiners on the waitlist when the event is full', async () => {
    const e = await teamEvent({ capacity: 2, teamSize: { min: 1, max: 4 } });
    const [leader, m2, m3] = await makeStudents(3, A.college._id);
    const t = (await createTeam(leader, e.id)).body.data;
    expect((await join(m2, t.joinCode)).body.data.outcome).toBe('confirmed');
    const third = await join(m3, t.joinCode);
    expect(third.body.data.outcome).toBe('waitlisted');
    expect(await counts(e.id)).toEqual({ confirmed: 2, waitlisted: 1 });
  });

  it('exactly one of many simultaneous joiners gets the last team place', async () => {
    const e = await teamEvent({ teamSize: { min: 1, max: 2 } });
    const leader = await makeStudent(A.college._id);
    const t = (await createTeam(leader, e.id)).body.data;
    const joiners = await makeStudents(8, A.college._id);
    const results = await Promise.all(joiners.map((j) => join(j, t.joinCode)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409 && r.body.error.code === 'TEAM_FULL')).toHaveLength(7);
    const team = await Team.findById(t.id);
    expect(team!.members.filter((m) => m.status === 'accepted')).toHaveLength(2);
    expect(await counts(e.id)).toEqual({ confirmed: 2, waitlisted: 0 });
  }, 60_000);

  it('only the leader ever receives the join code', async () => {
    const e = await teamEvent();
    const [leader, member] = await makeStudents(2, A.college._id);
    const t = (await createTeam(leader, e.id)).body.data;
    await join(member, t.joinCode);
    const asMember = await request(app).get(`${API}/teams/${t.id}`).set(bearer(member.token));
    expect(asMember.status).toBe(200);
    expect(asMember.body.data.joinCode).toBeNull();
    expect(JSON.stringify(asMember.body)).not.toContain(t.joinCode);
    expect(JSON.stringify(asMember.body)).not.toContain(leader.user.email); // members do not see each other's e-mail
    const asLeader = await request(app).get(`${API}/teams/${t.id}`).set(bearer(leader.token));
    expect(asLeader.body.data.joinCode).toBe(t.joinCode);
    const list = (await mineTeams(member)).body.data[0];
    expect(list.joinCode).toBeNull();
    expect((await post(member.token, `/teams/${t.id}/regenerate-code`)).status).toBe(404);
    const regen = await post(leader.token, `/teams/${t.id}/regenerate-code`);
    expect(regen.body.data.joinCode).not.toBe(t.joinCode);
    expect((await join(await makeStudent(A.college._id), t.joinCode)).status).toBe(404); // old code is dead
  });
});

describe('invitations', () => {
  it('invite → notify by e-mail → accept → registered', async () => {
    const e = await teamEvent();
    const [leader, friend] = await makeStudents(2, A.college._id);
    const t = (await createTeam(leader, e.id, 'Invite Crew')).body.data;
    const inv = await post(leader.token, `/teams/${t.id}/invite`, { email: friend.user.email.toUpperCase() });
    expect(inv.status).toBe(200);
    expect(outbox.some((m) => m.to === friend.user.email && /invited you/.test(m.subject))).toBe(true);
    expect(await Notification.findOne({ userId: friend.user._id, type: 'team_invitation' })).toBeTruthy();

    const mine = (await mineTeams(friend)).body.data;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: t.id, myStatus: 'invited', isLeader: false });
    expect(await Registration.countDocuments({ eventId: e._id, userId: friend.user._id })).toBe(0); // not registered until accepted

    const acc = await post(friend.token, `/teams/${t.id}/respond`, { accept: true });
    expect(acc.status).toBe(200);
    expect(acc.body.data.team).toMatchObject({ myStatus: 'accepted', status: 'ready' });
    expect((await Registration.findOne({ eventId: e._id, userId: friend.user._id }))!.status).toBe('confirmed');
    expect((await post(friend.token, `/teams/${t.id}/respond`, { accept: true })).status).toBe(404); // nothing pending any more
  });

  it('decline leaves no registration and allows a later re-invite', async () => {
    const e = await teamEvent();
    const [leader, friend] = await makeStudents(2, A.college._id);
    const t = (await createTeam(leader, e.id)).body.data;
    await post(leader.token, `/teams/${t.id}/invite`, { email: friend.user.email });
    expect((await post(friend.token, `/teams/${t.id}/respond`, { accept: false })).body.data).toEqual({ declined: true });
    expect(await Registration.countDocuments({ eventId: e._id, userId: friend.user._id })).toBe(0);
    expect((await mineTeams(friend)).body.data).toHaveLength(0);
    expect((await post(leader.token, `/teams/${t.id}/invite`, { email: friend.user.email })).status).toBe(200);
  });

  it('only the leader can invite; unknown, non-student, ineligible, duplicate and already-registered targets are refused', async () => {
    const e = await teamEvent({ teamSize: { min: 2, max: 3 } });
    const [leader, member, solo, foreign] = [await makeStudent(A.college._id), await makeStudent(A.college._id), await makeStudent(A.college._id), await makeStudent(B.college._id)];
    const t = (await createTeam(leader, e.id)).body.data;
    await join(member, t.joinCode);
    const invite = (token: string, email: string) => post(token, `/teams/${t.id}/invite`, { email });
    expect((await invite(member.token, solo.user.email)).status).toBe(404); // members cannot invite
    expect((await invite(leader.token, 'nobody@test.example')).status).toBe(404);
    expect((await invite(leader.token, A.organizer.email)).status).toBe(404); // not a student
    expect((await invite(leader.token, leader.user.email)).status).toBe(404);
    expect((await invite(leader.token, foreign.user.email)).body.error.code).toBe('NOT_ELIGIBLE');
    expect((await invite(leader.token, member.user.email)).status).toBe(409);
    expect((await invite(leader.token, solo.user.email)).status).toBe(200);
    expect((await invite(leader.token, solo.user.email)).body.error.code).toBe('ALREADY_INVITED');
    // 2 accepted + 1 pending = max 3, so one more invitation is refused
    const extra = await makeStudent(A.college._id);
    expect((await invite(leader.token, extra.user.email)).body.error.code).toBe('TEAM_FULL');
  });

  it('cannot accept someone else\'s invitation or one that does not exist', async () => {
    const e = await teamEvent();
    const [leader, friend, intruder] = await makeStudents(3, A.college._id);
    const t = (await createTeam(leader, e.id)).body.data;
    await post(leader.token, `/teams/${t.id}/invite`, { email: friend.user.email });
    expect((await post(intruder.token, `/teams/${t.id}/respond`, { accept: true })).status).toBe(404);
    expect(await Registration.countDocuments({ eventId: e._id, userId: intruder.user._id })).toBe(0);
  });
});

describe('leaving, removing and disbanding', () => {
  async function setup(extra: Record<string, unknown> = {}) {
    const e = await teamEvent(extra);
    const [leader, m2, m3] = await makeStudents(3, A.college._id);
    const t = (await createTeam(leader, e.id)).body.data;
    await join(m2, t.joinCode);
    await join(m3, t.joinCode);
    return { e, leader, m2, m3, t };
  }

  it('a member can leave: registration cancelled, team drops back to forming below the minimum, waitlist promoted', async () => {
    const { e, leader, m2, m3, t } = await setup({ capacity: 3, teamSize: { min: 3, max: 3 } });
    const waiter = await makeStudent(A.college._id);
    const t2 = (await createTeam(waiter, e.id, 'Waiting Team')).body.data; // waitlisted leader
    expect(await counts(e.id)).toEqual({ confirmed: 3, waitlisted: 1 });
    expect((await post(m3.token, `/teams/${t.id}/leave`)).status).toBe(200);
    expect((await Registration.findOne({ eventId: e._id, userId: m3.user._id }))!.status).toBe('cancelled');
    expect((await Registration.findOne({ eventId: e._id, userId: waiter.user._id }))!.status).toBe('confirmed'); // promoted
    expect(await counts(e.id)).toEqual({ confirmed: 3, waitlisted: 0 });
    const team = await request(app).get(`${API}/teams/${t.id}`).set(bearer(leader.token));
    expect(team.body.data).toMatchObject({ status: 'forming', acceptedCount: 2 });
    expect(t2.id).toBeTruthy();
    expect((await join(m3, t.joinCode)).status).toBe(200); // leaving is not a ban: they can rejoin
    expect(m2).toBeTruthy();
  });

  it('the leader cannot leave, and registrations that belong to a team cannot be cancelled directly', async () => {
    const { e, leader, m2, t } = await setup();
    const leave = await post(leader.token, `/teams/${t.id}/leave`);
    expect(leave.status).toBe(400);
    expect(leave.body.error.details).toMatchObject({ code: 'LEADER_CANNOT_LEAVE' });
    const reg = await Registration.findOne({ eventId: e._id, userId: m2.user._id });
    const direct = await post(m2.token, `/registrations/${reg!.id}/cancel`);
    expect(direct.status).toBe(400);
    expect(direct.body.error.details).toMatchObject({ code: 'TEAM_REGISTRATION' });
  });

  it('the leader can remove a member, who then cannot rejoin by code but can be re-invited', async () => {
    const { e, leader, m2, t } = await setup();
    expect((await request(app).delete(`${API}/teams/${t.id}/members/${m2.user.id}`).set(bearer(m2.token))).status).toBe(404); // not the leader
    expect((await request(app).delete(`${API}/teams/${t.id}/members/${leader.user.id}`).set(bearer(leader.token))).status).toBe(400);
    const rm = await request(app).delete(`${API}/teams/${t.id}/members/${m2.user.id}`).set(bearer(leader.token));
    expect(rm.status).toBe(200);
    expect((await Registration.findOne({ eventId: e._id, userId: m2.user._id }))!.status).toBe('cancelled');
    expect((await join(m2, t.joinCode)).status).toBe(403);
    expect((await post(leader.token, `/teams/${t.id}/invite`, { email: m2.user.email })).status).toBe(200);
    expect((await post(m2.token, `/teams/${t.id}/respond`, { accept: true })).status).toBe(200);
  });

  it('disbanding cancels every registration, kills the code and promotes the waitlist once', async () => {
    const { e, leader, m2, m3, t } = await setup({ capacity: 3 });
    const waiters = await makeStudents(2, A.college._id);
    for (const [i, w] of waiters.entries()) await createTeam(w, e.id, `Waiting ${i}`);
    expect(await counts(e.id)).toEqual({ confirmed: 3, waitlisted: 2 });
    expect((await post(m2.token, `/teams/${t.id}/disband`)).status).toBe(404); // leader only
    const res = await post(leader.token, `/teams/${t.id}/disband`);
    expect(res.status).toBe(200);
    for (const s of [leader, m2, m3]) expect((await Registration.findOne({ eventId: e._id, userId: s.user._id }))!.status).toBe('cancelled');
    expect((await Team.findById(t.id))!.status).toBe('disbanded');
    expect(await counts(e.id)).toEqual({ confirmed: 2, waitlisted: 0 });
    expect((await join(await makeStudent(A.college._id), t.joinCode)).status).toBe(404);
    expect((await mineTeams(leader)).body.data).toHaveLength(0);
    expect((await createTeam(leader, e.id, 'Second Try')).status).toBe(201); // can start over
  });

  it('team membership is frozen once the event has started', async () => {
    const { e, m2, leader, t } = await setup();
    await Event.updateOne({ _id: e._id }, { status: 'ongoing' });
    expect((await post(m2.token, `/teams/${t.id}/leave`)).body.error.code).toBe('EVENT_STARTED');
    expect((await post(leader.token, `/teams/${t.id}/disband`)).body.error.code).toBe('EVENT_STARTED');
  });
});

describe('team visibility and organizer management', () => {
  it('only members and the event\'s own organizers can read a team', async () => {
    const e = await teamEvent();
    const [leader, stranger] = await makeStudents(2, A.college._id);
    const t = (await createTeam(leader, e.id)).body.data;
    const get = (token: string) => request(app).get(`${API}/teams/${t.id}`).set(bearer(token));
    expect((await get(stranger.token)).status).toBe(404);
    expect((await get(B.t.organizer)).status).toBe(404);
    expect((await get(B.t.admin)).status).toBe(404);
    const colleague = await makeUser({ role: 'organizer', collegeId: A.college._id });
    expect((await get(await tokenFor(colleague))).status).toBe(404); // same college, not assigned
    const org = await get(A.t.organizer);
    expect(org.status).toBe(200);
    expect(org.body.data.joinCode).toBeNull();
    expect((await get(A.t.admin)).status).toBe(200);
    expect((await request(app).get(`${API}/teams/abc`).set(bearer(leader.token))).status).toBe(400);
  });

  it('organizers can list the teams of their event, and nobody else can', async () => {
    const e = await teamEvent();
    const [l1, l2] = await makeStudents(2, A.college._id);
    await createTeam(l1, e.id, 'First');
    await createTeam(l2, e.id, 'Second');
    const res = await request(app).get(`${API}/events/${e.id}/teams`).set(bearer(A.t.organizer));
    expect(res.body.data.map((t: any) => t.name)).toEqual(['First', 'Second']);
    expect(JSON.stringify(res.body)).not.toMatch(/"joinCode":"[A-Z2-9]{8}"/);
    expect((await request(app).get(`${API}/events/${e.id}/teams`).set(bearer(B.t.organizer))).status).toBe(404);
    expect((await request(app).get(`${API}/events/${e.id}/teams`).set(bearer(l1.token))).status).toBe(403);
  });

  it('removing a member\'s registration updates the team; removing the leader disbands it', async () => {
    const e = await teamEvent({ capacity: 3 });
    const [leader, m2, m3] = await makeStudents(3, A.college._id);
    const t = (await createTeam(leader, e.id)).body.data;
    await join(m2, t.joinCode);
    await join(m3, t.joinCode);
    const waiter = await makeStudent(A.college._id);
    await createTeam(waiter, e.id, 'Waiter');
    const remove = async (s: S) => {
      const reg = await Registration.findOne({ eventId: e._id, userId: s.user._id });
      return request(app).post(`${API}/events/${e.id}/registrations/${reg!.id}/remove`).set(bearer(A.t.organizer)).send({ reason: 'Eligibility check failed' });
    };
    expect((await remove(m3)).status).toBe(200);
    expect((await Registration.findOne({ eventId: e._id, userId: m3.user._id }))!.status).toBe('rejected');
    const team = await Team.findById(t.id);
    expect(team!.members.find((m) => String(m.userId) === m3.user.id)!.status).toBe('removed');
    expect((await Registration.findOne({ eventId: e._id, userId: waiter.user._id }))!.status).toBe('confirmed'); // seat reused

    expect((await remove(leader)).status).toBe(200);
    expect((await Team.findById(t.id))!.status).toBe('disbanded');
    expect(await Registration.countDocuments({ eventId: e._id, teamId: t.id, status: { $in: ['confirmed', 'waitlisted'] } })).toBe(0);
    const e2 = (await Event.findById(e.id))!;
    expect(e2.confirmedCount).toBe(await Registration.countDocuments({ eventId: e._id, status: 'confirmed' }));
    expect(e2.waitlistCount).toBe(await Registration.countDocuments({ eventId: e._id, status: 'waitlisted' }));
  });

  it('individual registration of a student who is also invited elsewhere does not double-count', async () => {
    const e = await teamEvent();
    const [leader, friend] = await makeStudents(2, A.college._id);
    const t = (await createTeam(leader, e.id)).body.data;
    await post(leader.token, `/teams/${t.id}/invite`, { email: friend.user.email });
    expect((await registerFor(friend.token, e.id)).status).toBe(400); // team event: individual registration refused
    expect((await post(friend.token, `/teams/${t.id}/respond`, { accept: true })).status).toBe(200);
    expect(await Registration.countDocuments({ eventId: e._id, userId: friend.user._id })).toBe(1);
  });
});
