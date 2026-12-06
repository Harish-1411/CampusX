import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { Event, Registration } from '../src/models';
import { API, app, bearer, makeEvent, makeStudent, makeStudents, makeTenant, registerFor, type Tenant } from './helpers';

let T: Tenant;
beforeAll(async () => {
  T = await makeTenant();
});

/** The invariants that must hold after ANY interleaving of registrations and cancellations. */
async function expectConsistent(eventId: string) {
  const e = (await Event.findById(eventId))!;
  const [confirmed, waitlisted] = await Promise.all([
    Registration.countDocuments({ eventId, status: 'confirmed' }),
    Registration.countDocuments({ eventId, status: 'waitlisted' }),
  ]);
  expect(e.confirmedCount, 'confirmedCount matches real confirmed registrations').toBe(confirmed);
  expect(e.waitlistCount, 'waitlistCount matches real waitlisted registrations').toBe(waitlisted);
  if (e.capacity) {
    expect(confirmed, 'never overbooked').toBeLessThanOrEqual(e.capacity);
    if (waitlisted > 0) expect(confirmed, 'no free seat while people are waiting').toBe(e.capacity);
  }
  const dupes = await Registration.aggregate([{ $group: { _id: { e: '$eventId', u: '$userId' }, n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }]);
  expect(dupes).toHaveLength(0);
  return { confirmed, waitlisted };
}

describe('concurrent registration', () => {
  it('never overbooks: 30 simultaneous registrants for 5 seats', async () => {
    const e = await makeEvent(T, { capacity: 5 });
    const students = await makeStudents(30, T.college._id);
    const results = await Promise.all(students.map((s) => registerFor(s.token, e.id)));
    expect(results.every((r) => r.status === 201)).toBe(true);
    const outcomes = results.map((r) => r.body.data.outcome);
    expect(outcomes.filter((o) => o === 'confirmed')).toHaveLength(5);
    expect(outcomes.filter((o) => o === 'waitlisted')).toHaveLength(25);
    expect(await expectConsistent(e.id)).toEqual({ confirmed: 5, waitlisted: 25 });

    // every waitlisted person has a distinct position 1..25
    const list = await request(app).get(`${API}/events/${e.id}/registrations?status=waitlisted&limit=100`).set(bearer(T.t.organizer));
    expect(list.body.data.map((r: any) => r.waitlistPosition).sort((a: number, b: number) => a - b)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
  }, 60_000);

  it('a single student double-clicking creates exactly one registration', async () => {
    const e = await makeEvent(T, { capacity: 10 });
    const s = await makeStudent(T.college._id);
    const results = await Promise.all(Array.from({ length: 10 }, () => registerFor(s.token, e.id)));
    const codes = results.map((r) => r.status);
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.filter((c) => c === 409)).toHaveLength(9);
    expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'ALREADY_REGISTERED')).toBe(true);
    expect(await Registration.countDocuments({ eventId: e._id, userId: s.user._id })).toBe(1);
    expect(await expectConsistent(e.id)).toEqual({ confirmed: 1, waitlisted: 0 });
  }, 60_000);

  it('the last seat goes to exactly one of many simultaneous registrants', async () => {
    const e = await makeEvent(T, { capacity: 1 });
    const students = await makeStudents(12, T.college._id);
    const results = await Promise.all(students.map((s) => registerFor(s.token, e.id)));
    expect(results.filter((r) => r.body.data.outcome === 'confirmed')).toHaveLength(1);
    expect(await expectConsistent(e.id)).toEqual({ confirmed: 1, waitlisted: 11 });
  }, 60_000);

  it('stays consistent while cancellations and new registrations race', async () => {
    const e = await makeEvent(T, { capacity: 4 });
    const first = await makeStudents(10, T.college._id);
    const regs: string[] = [];
    for (const s of first) regs.push((await registerFor(s.token, e.id)).body.data.registration.id); // 4 confirmed, 6 waitlisted
    const newcomers = await makeStudents(10, T.college._id);

    const cancels = first.slice(0, 4).map((s, i) => request(app).post(`${API}/registrations/${regs[i]}/cancel`).set(bearer(s.token)));
    const joins = newcomers.map((s) => registerFor(s.token, e.id));
    const settled = await Promise.all([...cancels, ...joins]);
    expect(settled.every((r) => [200, 201].includes(r.status))).toBe(true);

    const { confirmed, waitlisted } = await expectConsistent(e.id);
    expect(confirmed).toBe(4); // seats were refilled, never exceeded
    expect(confirmed + waitlisted).toBe(16); // 20 people, 4 cancelled
    // FIFO still holds: all six original waitlisters are ahead of every newcomer who is still waiting
    const originals = new Set(first.slice(4).map((s) => String(s.user._id)));
    const stillWaiting = await Registration.find({ eventId: e._id, status: 'waitlisted' }).sort({ registeredAt: 1 });
    const firstNewcomerIdx = stillWaiting.findIndex((r) => !originals.has(String(r.userId)));
    if (firstNewcomerIdx >= 0) expect(stillWaiting.slice(firstNewcomerIdx).every((r) => !originals.has(String(r.userId)))).toBe(true);
  }, 90_000);

  it('concurrent capacity increase and registrations keep the counters exact', async () => {
    const e = await makeEvent(T, { capacity: 2 });
    const students = await makeStudents(10, T.college._id);
    const patch = request(app).patch(`${API}/events/${e.id}`).set(bearer(T.t.organizer)).send({ capacity: 6 });
    const results = await Promise.all([patch, ...students.map((s) => registerFor(s.token, e.id))]);
    expect(results[0]!.status).toBe(200);
    expect(await expectConsistent(e.id)).toEqual({ confirmed: 6, waitlisted: 4 });
  }, 60_000);

  it('registering is rejected consistently when the event is cancelled mid-flight', async () => {
    const e = await makeEvent(T, { capacity: 3 });
    const students = await makeStudents(8, T.college._id);
    const cancel = request(app).post(`${API}/events/${e.id}/transition`).set(bearer(T.t.organizer)).send({ action: 'cancel' });
    await Promise.all([cancel, ...students.map((s) => registerFor(s.token, e.id))]);
    const after = (await Event.findById(e.id))!;
    expect(after.status).toBe('cancelled');
    expect(await Registration.countDocuments({ eventId: e._id, status: { $in: ['confirmed', 'waitlisted'] } })).toBe(0);
    expect([after.confirmedCount, after.waitlistCount]).toEqual([0, 0]);
  }, 60_000);
});
