import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { AuditLog, Event, Notification, Registration } from '../src/models';
import { checkEligibility } from '../src/modules/events/eligibility';
import { outbox } from '../src/utils/mailer';
import { API, DAY, HOUR, app, bearer, makeCollege, makeEvent, makeStudent, makeStudents, makeTenant, makeUser, registerFor, tokenFor, type Tenant } from './helpers';

let A: Tenant;
let B: Tenant;
beforeAll(async () => {
  A = await makeTenant();
  B = await makeTenant();
});
const counts = async (id: string) => {
  const e = await Event.findById(id);
  return { confirmed: e!.confirmedCount, waitlisted: e!.waitlistCount };
};
const cancel = (token: string, regId: string) => request(app).post(`${API}/registrations/${regId}/cancel`).set(bearer(token));
const mine = (token: string) => request(app).get(`${API}/registrations/mine`).set(bearer(token));

describe('eligibility rules (unit)', () => {
  const now = new Date();
  const base = { status: 'registration_open', visibility: 'public', collegeId: 'c1', registrationOpensAt: new Date(+now - HOUR), registrationClosesAt: new Date(+now + HOUR), allowExternalColleges: false, eligibleCollegeIds: [] as string[] };
  const student = (collegeId: string | null) => ({ role: 'student', collegeId });
  it.each([
    ['anonymous', base, null, 'LOGIN_REQUIRED'],
    ['non-student', base, { role: 'organizer', collegeId: 'c1' }, 'NOT_A_STUDENT'],
    ['not open', { ...base, status: 'published' }, student('c1'), 'REGISTRATION_NOT_OPEN'],
    ['not started', { ...base, registrationOpensAt: new Date(+now + HOUR) }, student('c1'), 'REGISTRATION_NOT_STARTED'],
    ['closed', { ...base, registrationClosesAt: new Date(+now - 1) }, student('c1'), 'REGISTRATION_CLOSED'],
    ['own college', base, student('c1'), null],
    ['other college, externals off', base, student('c2'), 'NOT_ELIGIBLE'],
    ['other college, externals on', { ...base, allowExternalColleges: true }, student('c2'), null],
    ['no college, externals on', { ...base, allowExternalColleges: true }, student(null), null],
    ['no college, externals off', base, student(null), 'NOT_ELIGIBLE'],
    ['listed college', { ...base, eligibleCollegeIds: ['c2'] }, student('c2'), null],
    ['unlisted college (list beats allowExternal)', { ...base, allowExternalColleges: true, eligibleCollegeIds: ['c2'] }, student('c3'), 'NOT_ELIGIBLE'],
    ['private, other college', { ...base, visibility: 'private', allowExternalColleges: true }, student('c2'), 'NOT_ELIGIBLE'],
    ['private, own college', { ...base, visibility: 'private' }, student('c1'), null],
  ])('%s', (_n, event, viewer, code) => {
    const r = checkEligibility(event, viewer as any, now);
    if (code === null) expect(r.ok).toBe(true);
    else expect(r).toMatchObject({ ok: false, code });
  });
});

describe('registering', () => {
  it('confirms a student, increments the counter, audits and e-mails them', async () => {
    const e = await makeEvent(A, { capacity: 10 });
    const s = await makeStudent(A.college._id);
    const res = await registerFor(s.token, e.id);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ outcome: 'confirmed', waitlistPosition: null });
    expect(res.body.data.registration).toMatchObject({ status: 'confirmed', collegeId: A.college.id, participantCollegeId: A.college.id });
    expect(await counts(e.id)).toEqual({ confirmed: 1, waitlisted: 0 });
    expect(await AuditLog.findOne({ action: 'registration.create', actorId: s.user._id })).toBeTruthy();
    expect(await Notification.findOne({ userId: s.user._id, type: 'registration_confirmed' })).toBeTruthy();
    expect(outbox.some((m) => m.to === s.user.email && /confirmed/i.test(m.subject))).toBe(true);
  });

  it('prevents duplicate registrations', async () => {
    const e = await makeEvent(A);
    const s = await makeStudent(A.college._id);
    expect((await registerFor(s.token, e.id)).status).toBe(201);
    const dup = await registerFor(s.token, e.id);
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('ALREADY_REGISTERED');
    expect(await Registration.countDocuments({ eventId: e._id, userId: s.user._id })).toBe(1);
    expect(await counts(e.id)).toEqual({ confirmed: 1, waitlisted: 0 });
  });

  it('only students may register, and the body is strictly validated', async () => {
    const e = await makeEvent(A);
    for (const token of [A.t.organizer, A.t.admin, A.t.judge]) expect((await registerFor(token, e.id)).status).toBe(403);
    expect((await request(app).post(`${API}/registrations`).send({ eventId: e.id })).status).toBe(401);
    const s = await makeStudent(A.college._id);
    const post = (b: object) => request(app).post(`${API}/registrations`).set(bearer(s.token)).send(b);
    expect((await post({})).status).toBe(400);
    expect((await post({ eventId: 'abc' })).status).toBe(400);
    expect((await post({ eventId: e.id, status: 'confirmed' })).status).toBe(400); // cannot choose own status
    expect((await post({ eventId: e.id, userId: A.organizer.id })).status).toBe(400); // cannot register someone else
    expect((await post({ eventId: '64b000000000000000000000' })).status).toBe(404);
  });

  it('enforces the registration window and event status', async () => {
    const s = await makeStudent(A.college._id);
    const now = Date.now();
    const closed = await makeEvent(A, { registrationOpensAt: new Date(now - 3 * DAY), registrationClosesAt: new Date(now - HOUR) });
    const notYet = await makeEvent(A, { registrationOpensAt: new Date(now + HOUR), registrationClosesAt: new Date(now + DAY) });
    const published = await makeEvent(A, { status: 'published' });
    const ongoing = await makeEvent(A, { status: 'ongoing' });
    for (const [e, code] of [[closed, 'REGISTRATION_CLOSED'], [notYet, 'REGISTRATION_NOT_STARTED'], [published, 'REGISTRATION_NOT_OPEN'], [ongoing, 'REGISTRATION_NOT_OPEN']] as const) {
      const r = await registerFor(s.token, e.id);
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe(code);
      expect(await counts(e.id)).toEqual({ confirmed: 0, waitlisted: 0 });
    }
  });

  it('applies the college eligibility rules on the server', async () => {
    const own = await makeStudent(A.college._id);
    const foreign = await makeStudent(B.college._id);
    const independent = await makeStudent();
    const closedToOthers = await makeEvent(A);
    expect((await registerFor(own.token, closedToOthers.id)).status).toBe(201);
    for (const s of [foreign, independent]) {
      const r = await registerFor(s.token, closedToOthers.id);
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('NOT_ELIGIBLE');
    }
    const open = await makeEvent(A, { allowExternalColleges: true });
    for (const s of [foreign, independent]) expect((await registerFor(s.token, open.id)).status).toBe(201);
    const listed = await makeEvent(A, { allowExternalColleges: true, eligibleCollegeIds: [B.college._id] });
    expect((await registerFor(foreign.token, listed.id)).status).toBe(201);
    expect((await registerFor(independent.token, listed.id)).status).toBe(403);
    const other = await makeCollege();
    expect((await registerFor((await makeStudent(other._id)).token, listed.id)).status).toBe(403);
  });

  it('records the participant college separately from the organising college', async () => {
    const e = await makeEvent(A, { allowExternalColleges: true });
    const foreign = await makeStudent(B.college._id);
    const res = await registerFor(foreign.token, e.id);
    expect(res.body.data.registration).toMatchObject({ collegeId: A.college.id, participantCollegeId: B.college.id });
  });

  it('refuses individual registration for team events', async () => {
    const e = await makeEvent(A, { participationType: 'team', teamSize: { min: 2, max: 3 } });
    const r = await registerFor((await makeStudent(A.college._id)).token, e.id);
    expect(r.status).toBe(400);
    expect(r.body.error.details).toMatchObject({ code: 'TEAM_EVENT' });
  });

  it('warns about overlapping events without blocking the registration', async () => {
    const s = await makeStudent(A.college._id);
    const base = Date.now() + 20 * DAY;
    const first = await makeEvent(A, { startAt: new Date(base), endAt: new Date(base + 4 * HOUR) });
    const clash = await makeEvent(A, { startAt: new Date(base + 2 * HOUR), endAt: new Date(base + 6 * HOUR) });
    const later = await makeEvent(A, { startAt: new Date(base + 8 * HOUR), endAt: new Date(base + 9 * HOUR) });
    expect((await registerFor(s.token, first.id)).body.data.conflicts).toEqual([]);
    const r = await registerFor(s.token, clash.id);
    expect(r.status).toBe(201);
    expect(r.body.data.conflicts.map((c: any) => c.id)).toEqual([first.id]);
    expect((await registerFor(s.token, later.id)).body.data.conflicts).toEqual([]);
  });
});

describe('capacity and waitlist', () => {
  it('confirms up to capacity then waitlists in order', async () => {
    const e = await makeEvent(A, { capacity: 2 });
    const students = await makeStudents(5, A.college._id);
    const out = [];
    for (const s of students) out.push((await registerFor(s.token, e.id)).body.data);
    expect(out.map((o) => o.outcome)).toEqual(['confirmed', 'confirmed', 'waitlisted', 'waitlisted', 'waitlisted']);
    expect(out.map((o) => o.waitlistPosition)).toEqual([null, null, 1, 2, 3]);
    expect(await counts(e.id)).toEqual({ confirmed: 2, waitlisted: 3 });
    const detail = await request(app).get(`${API}/catalog/events/${e.slug}`);
    expect(detail.body.data).toMatchObject({ spotsLeft: 0, isFull: true, waitlistCount: 3 });
  });

  it('promotes the oldest waitlisted person (FIFO) when a confirmed seat is cancelled, and tells them', async () => {
    const e = await makeEvent(A, { capacity: 2 });
    const [s1, s2, s3, s4, s5] = await makeStudents(5, A.college._id);
    const regs = [];
    for (const s of [s1, s2, s3, s4, s5]) regs.push((await registerFor(s.token, e.id)).body.data.registration.id);

    expect((await cancel(s1.token, regs[0]!)).body.data).toMatchObject({ cancelled: true, promoted: 1 });
    const statusOf = async (s: { token: string }) => (await mine(s.token)).body.data[0];
    expect((await statusOf(s3)).status).toBe('confirmed');
    expect((await statusOf(s4))).toMatchObject({ status: 'waitlisted', waitlistPosition: 1 });
    expect((await statusOf(s5))).toMatchObject({ status: 'waitlisted', waitlistPosition: 2 });
    expect(await counts(e.id)).toEqual({ confirmed: 2, waitlisted: 2 });
    expect(await Notification.findOne({ userId: s3.user._id, title: /You're in/ })).toBeTruthy();
    expect(outbox.some((m) => m.to === s3.user.email && /You're in/.test(m.subject))).toBe(true);

    await cancel(s2.token, regs[1]!);
    expect((await statusOf(s4)).status).toBe('confirmed');
    expect((await statusOf(s5)).waitlistPosition).toBe(1);
  });

  it('cancelling a waitlisted registration frees no seat and shifts the queue', async () => {
    const e = await makeEvent(A, { capacity: 1 });
    const [s1, s2, s3] = await makeStudents(3, A.college._id);
    await registerFor(s1.token, e.id);
    const w1 = (await registerFor(s2.token, e.id)).body.data.registration.id;
    await registerFor(s3.token, e.id);
    expect((await cancel(s2.token, w1)).body.data.promoted).toBe(0);
    expect(await counts(e.id)).toEqual({ confirmed: 1, waitlisted: 1 });
    expect((await mine(s3.token)).body.data[0].waitlistPosition).toBe(1);
  });

  it('cancelling twice is rejected and the counters stay exact', async () => {
    const e = await makeEvent(A, { capacity: 3 });
    const s = await makeStudent(A.college._id);
    const id = (await registerFor(s.token, e.id)).body.data.registration.id;
    expect((await cancel(s.token, id)).status).toBe(200);
    const again = await cancel(s.token, id);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('NOT_ACTIVE');
    expect(await counts(e.id)).toEqual({ confirmed: 0, waitlisted: 0 });
  });

  it('lets a cancelled student register again, at the back of the queue', async () => {
    const e = await makeEvent(A, { capacity: 1 });
    const [s1, s2] = await makeStudents(2, A.college._id);
    const id = (await registerFor(s1.token, e.id)).body.data.registration.id;
    await registerFor(s2.token, e.id); // waitlisted
    await cancel(s1.token, id); // s2 promoted
    const again = await registerFor(s1.token, e.id);
    expect(again.status).toBe(201);
    expect(again.body.data).toMatchObject({ outcome: 'waitlisted', waitlistPosition: 1 });
    expect(await Registration.countDocuments({ eventId: e._id, userId: s1.user._id })).toBe(1); // same document re-used
  });

  it('unlimited events never waitlist', async () => {
    const e = await makeEvent(A); // no capacity
    for (const s of await makeStudents(4, A.college._id)) expect((await registerFor(s.token, e.id)).body.data.outcome).toBe('confirmed');
    expect(await counts(e.id)).toEqual({ confirmed: 4, waitlisted: 0 });
    expect((await request(app).get(`${API}/catalog/events/${e.slug}`)).body.data).toMatchObject({ capacity: null, spotsLeft: null, isFull: false });
  });

  it('raising or removing the capacity promotes the waitlist; lowering it below the confirmed count is refused', async () => {
    const e = await makeEvent(A, { capacity: 2 });
    const students = await makeStudents(6, A.college._id);
    for (const s of students) await registerFor(s.token, e.id);
    const patch = (b: object) => request(app).patch(`${API}/events/${e.id}`).set(bearer(A.t.organizer)).send(b);

    const low = await patch({ capacity: 1 });
    expect(low.status).toBe(409);
    expect(low.body.error.code).toBe('CAPACITY_BELOW_CONFIRMED');
    expect((await patch({ capacity: 4 })).status).toBe(200);
    expect(await counts(e.id)).toEqual({ confirmed: 4, waitlisted: 2 });
    expect((await mine(students[2]!.token)).body.data[0].status).toBe('confirmed');
    expect((await mine(students[4]!.token)).body.data[0].waitlistPosition).toBe(1);
    expect((await patch({ capacity: null })).status).toBe(200);
    expect(await counts(e.id)).toEqual({ confirmed: 6, waitlisted: 0 });
    expect(await Registration.countDocuments({ eventId: e._id, status: 'waitlisted' })).toBe(0);
  });

  it('blocks cancellation once the event has started, and protects other people\'s registrations', async () => {
    const e = await makeEvent(A, { capacity: 5 });
    const [s1, s2] = await makeStudents(2, A.college._id);
    const id = (await registerFor(s1.token, e.id)).body.data.registration.id;
    const missing = await cancel(s2.token, '64b000000000000000000000');
    const foreign = await cancel(s2.token, id);
    expect(foreign.status).toBe(404);
    expect(foreign.body.error).toEqual(missing.body.error); // another student's registration is indistinguishable from a missing one
    expect((await cancel(A.t.organizer, id)).status).toBe(403); // organizers use the management endpoint instead
    await Event.updateOne({ _id: e._id }, { status: 'ongoing' });
    const late = await cancel(s1.token, id);
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('EVENT_STARTED');
    expect((await Registration.findById(id))!.status).toBe('confirmed');
  });

  it('audits registration and cancellation', async () => {
    const e = await makeEvent(A);
    const s = await makeStudent(A.college._id);
    const id = (await registerFor(s.token, e.id)).body.data.registration.id;
    await cancel(s.token, id);
    expect(await AuditLog.findOne({ action: 'registration.cancel', entityId: id })).toBeTruthy();
  });
});

describe('my registrations', () => {
  it('lists only my own registrations with event details and waitlist position', async () => {
    const e = await makeEvent(A, { capacity: 1 });
    const [s1, s2] = await makeStudents(2, A.college._id);
    await registerFor(s1.token, e.id);
    await registerFor(s2.token, e.id);
    const r = await mine(s2.token);
    expect(r.body.data).toHaveLength(1);
    expect(r.body.data[0]).toMatchObject({ status: 'waitlisted', waitlistPosition: 1, event: { id: e.id, title: e.title, college: { code: expect.any(String) } } });
    expect((await mine(A.t.organizer)).status).toBe(403);
  });
});

describe('organizer registration management', () => {
  let T: Tenant;
  let ev: any;
  let people: Awaited<ReturnType<typeof makeStudents>>;
  beforeAll(async () => {
    T = await makeTenant();
    ev = await makeEvent(T, { capacity: 2 });
    people = await makeStudents(4, T.college._id);
    for (const p of people) await registerFor(p.token, ev.id);
  });
  const list = (token: string, q = '') => request(app).get(`${API}/events/${ev.id}/registrations${q}`).set(bearer(token));

  it('lists registrations with status summary, waitlist positions, search and pagination', async () => {
    const res = await list(T.t.organizer);
    expect(res.status).toBe(200);
    expect(res.body.summary).toMatchObject({ confirmed: 2, waitlisted: 2 });
    expect(res.body.data.map((r: any) => r.waitlistPosition)).toEqual([null, null, 1, 2]);
    expect(res.body.data[0].user).toMatchObject({ email: people[0]!.user.email });
    expect((await list(T.t.organizer, '?status=waitlisted')).body.data).toHaveLength(2);
    expect((await list(T.t.organizer, `?search=${encodeURIComponent(people[3]!.user.email)}`)).body.data).toHaveLength(1);
    const page = await list(T.t.organizer, '?limit=3&page=2');
    expect(page.body.data).toHaveLength(1);
    expect(page.body.meta).toMatchObject({ total: 4, totalPages: 2 });
    expect((await list(T.t.admin)).status).toBe(200);
  });

  it('is invisible to students, other organizers and other colleges', async () => {
    const colleague = await makeUser({ role: 'organizer', collegeId: T.college._id });
    for (const token of [people[0]!.token, T.t.judge, B.t.admin, B.t.organizer, await tokenFor(colleague)]) {
      const r = await list(token);
      expect([403, 404]).toContain(r.status);
      expect(JSON.stringify(r.body)).not.toContain(people[0]!.user.email);
    }
  });

  it('removing a registration rejects it, promotes the waitlist, tells the student and blocks re-registration', async () => {
    const target = (await list(T.t.organizer)).body.data[0];
    const res = await request(app).post(`${API}/events/${ev.id}/registrations/${target.id}/remove`).set(bearer(T.t.organizer)).send({ reason: 'Not a student of the host college' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ removed: true, promoted: 1 });
    expect(await counts(ev.id)).toEqual({ confirmed: 2, waitlisted: 1 });
    const mineAfter = (await mine(people[0]!.token)).body.data[0];
    expect(mineAfter).toMatchObject({ status: 'rejected', cancellationReason: 'Not a student of the host college' });
    expect((await mine(people[2]!.token)).body.data[0].status).toBe('confirmed');
    const again = await registerFor(people[0]!.token, ev.id);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('REGISTRATION_REJECTED');
    expect(await AuditLog.findOne({ action: 'registration.remove', entityId: target.id })).toBeTruthy();
    expect((await request(app).post(`${API}/events/${ev.id}/registrations/${target.id}/remove`).set(bearer(T.t.organizer)).send({})).status).toBe(409);
  });

  it('cannot remove registrations through another college or another event', async () => {
    const target = (await list(T.t.organizer, '?status=confirmed')).body.data[0];
    expect((await request(app).post(`${API}/events/${ev.id}/registrations/${target.id}/remove`).set(bearer(B.t.admin)).send({})).status).toBe(404);
    const otherEvent = await makeEvent(T);
    expect((await request(app).post(`${API}/events/${otherEvent.id}/registrations/${target.id}/remove`).set(bearer(T.t.organizer)).send({})).status).toBe(404);
  });
});
