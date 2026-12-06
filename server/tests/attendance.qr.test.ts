import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AttendanceRecord, AuditLog, Event, Notification, QrCredential, Registration } from '../src/models';
import { API, MIN, app, bearer, credOf, getPass, makeEvent, makeStudent, makeTenant, makeUser, myPass, registerFor, scan, scenario, sha256, startEvent, tokenFor, tokenOf } from './attendance.helpers';

const orgPost = (token: string, path: string, body: unknown = {}) => request(app).post(`${API}/attendance${path}`).set(bearer(token)).send(body as object);

describe('QR pass generation', () => {
  it('issues one opaque pass per confirmed registration, idempotently, and stores only its hash', async () => {
    const { ev, people } = await scenario(1);
    await startEvent(ev);
    const a = await getPass(people[0]!.token, ev.id);
    expect(a.status).toBe(201);
    const b = await getPass(people[0]!.token, ev.id);
    expect(b.body.data.pass.id).toBe(a.body.data.pass.id);
    expect(await QrCredential.countDocuments({ eventId: ev._id })).toBe(1);

    const mine = await myPass(people[0]!.token, ev.id);
    const token: string = mine.body.data.pass.token;
    expect(token).toMatch(/^cx1\.[A-Za-z0-9_-]{43}$/);
    const cred = await credOf(people[0]!.user._id, ev._id);
    expect(cred!.tokenHash).toBe(sha256(token));
    expect(cred!.tokenHash).not.toBe(token);
    expect(JSON.stringify(cred!.toJSON())).not.toContain(cred!.tokenHash); // never serialized
    // The token carries no personal data and is not a function of identifiers you could guess.
    for (const leak of [people[0]!.user.email, String(people[0]!.user._id), String(ev._id), people[0]!.user.name]) expect(token).not.toContain(leak);
  });

  it('shows the data the pass page needs and nothing about other people', async () => {
    const { ev, people } = await scenario(2);
    await startEvent(ev);
    await getPass(people[0]!.token, ev.id);
    const d = (await myPass(people[0]!.token, ev.id)).body.data;
    expect(d.student.name).toBe(people[0]!.user.name);
    expect(d.event.title).toBe(ev.title);
    expect(d.registration.status).toBe('confirmed');
    expect(d.pass.expiresAt).toBeTruthy();
    // The second student's pass is untouched by the first student's request.
    expect((await myPass(people[1]!.token, ev.id)).body.data.pass).toBeNull();
  });

  it('refuses passes for unregistered, waitlisted, cancelled or foreign registrations', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    const outsider = await makeStudent(t.college._id);
    expect((await getPass(outsider.token, ev.id)).status).toBe(404);
    await Registration.updateOne({ userId: people[0]!.user._id, eventId: ev._id }, { $set: { status: 'waitlisted' } });
    expect((await getPass(people[0]!.token, ev.id)).status).toBe(409);
    // A student may never name someone else's registration.
    const reg = await Registration.findOne({ eventId: ev._id });
    const r = await orgPost(people[0]!.token, `/events/${ev.id}/qr`, { registrationId: String(reg!._id) });
    expect(r.status).toBe(403);
  });

  it('keeps passes event-specific: a pass for event A is rejected at event B of the same college', async () => {
    const { t, ev, people } = await scenario(1);
    const evB = await makeEvent(t);
    await registerFor(people[0]!.token, evB.id);
    await startEvent(ev); await startEvent(evB);
    const tokenA = await tokenOf(people[0]!, ev.id);
    const tokenB = await tokenOf(people[0]!, evB.id);
    expect(tokenA).not.toBe(tokenB);
    const wrong = await scan(t.t.organizer, evB.id, { token: tokenA, mode: 'check_in' });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.code).toBe('WRONG_EVENT');
    expect(wrong.body.error.details).toBeUndefined(); // nothing about the owner leaks
    expect(await AttendanceRecord.countDocuments({ eventId: evB._id })).toBe(0);
    expect((await scan(t.t.organizer, evB.id, { token: tokenB, mode: 'check_in' })).status).toBe(200);
  });

  it('lets only event managers regenerate or revoke, and every change is audited', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    const old = await tokenOf(people[0]!, ev.id);
    const reg = await Registration.findOne({ eventId: ev._id });

    expect((await orgPost(people[0]!.token, `/events/${ev.id}/qr`, { registrationId: String(reg!._id) })).status).toBe(403);
    const regen = await orgPost(t.t.organizer, `/events/${ev.id}/qr`, { registrationId: String(reg!._id), reason: 'screenshot leaked' });
    expect(regen.status).toBe(201);
    expect(regen.body.data.pass.version).toBe(2);

    const stale = await scan(t.t.organizer, ev.id, { token: old, mode: 'check_in' });
    expect(stale.body.error.code).toBe('PASS_REPLACED');
    const fresh = (await myPass(people[0]!.token, ev.id)).body.data.pass;
    expect(fresh.token).not.toBe(old);

    const revoke = await orgPost(t.t.organizer, `/qr/${fresh.id}/revoke`, { reason: 'Disciplinary hold' });
    expect(revoke.status).toBe(200);
    expect((await orgPost(t.t.organizer, `/qr/${fresh.id}/revoke`, { reason: 'Again please' })).status).toBe(409);
    expect((await myPass(people[0]!.token, ev.id)).body.data.pass.token).toBeNull(); // a revoked pass is no longer displayable
    const dead = await scan(t.t.organizer, ev.id, { token: fresh.token, mode: 'check_in' });
    expect(dead.body.error.code).toBe('PASS_REVOKED');
    // The student cannot talk their way back in.
    expect((await getPass(people[0]!.token, ev.id)).status).toBe(409);

    const actions = (await AuditLog.find({ entityType: 'QrCredential' })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['attendance.qr.issue', 'attendance.qr.regenerate', 'attendance.qr.revoke']));
  });

  it('isolates tenants: another college’s staff cannot regenerate or revoke', async () => {
    const { ev, people } = await scenario(1);
    await startEvent(ev);
    await getPass(people[0]!.token, ev.id);
    const cred = await credOf(people[0]!.user._id, ev._id);
    const other = await makeTenant();
    expect((await orgPost(other.t.organizer, `/events/${ev.id}/qr`, { registrationId: String((await Registration.findOne({ eventId: ev._id }))!._id) })).status).toBe(404);
    expect((await orgPost(other.t.admin, `/qr/${cred!.id}/revoke`, { reason: 'trying my luck' })).status).toBe(404);
    expect((await QrCredential.findById(cred!.id))!.status).toBe('active');
  });

  it('bulk-issues missing passes without touching existing ones', async () => {
    const { t, ev, people } = await scenario(3);
    await startEvent(ev);
    const first = await tokenOf(people[0]!, ev.id);
    const r = await orgPost(t.t.organizer, `/events/${ev.id}/qr`, { all: true });
    expect(r.body.data.issued).toBe(2);
    expect((await myPass(people[0]!.token, ev.id)).body.data.pass.token).toBe(first);
    expect(await QrCredential.countDocuments({ eventId: ev._id })).toBe(3);
  });

  it('revokes the pass automatically when the organizer removes a registration, and again if the event is cancelled', async () => {
    const { t, ev, people } = await scenario(2);
    await startEvent(ev);
    const tok = await tokenOf(people[0]!, ev.id);
    await tokenOf(people[1]!, ev.id);
    const reg = await Registration.findOne({ eventId: ev._id, userId: people[0]!.user._id });
    const rm = await request(app).post(`${API}/events/${ev.id}/registrations/${reg!.id}/remove`).set(bearer(t.t.organizer)).send({ reason: 'No-show policy' });
    expect(rm.status).toBe(200);
    expect((await credOf(people[0]!.user._id, ev._id))!.status).toBe('revoked');
    expect((await scan(t.t.organizer, ev.id, { token: tok, mode: 'check_in' })).body.error.code).toBe('PASS_REVOKED');
    const cancel = await request(app).post(`${API}/events/${ev.id}/transition`).set(bearer(t.t.organizer)).send({ action: 'cancel', note: 'Venue unavailable' });
    expect(cancel.status).toBe(200);
    expect((await QrCredential.find({ eventId: ev._id })).every((c) => c.status === 'revoked')).toBe(true);
  });
});

describe('scanning, check-in and check-out', () => {
  it('checks a student in, records the timestamp, notifies them and audits it', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev, { startMinAgo: 5 });
    const token = await tokenOf(people[0]!, ev.id);
    const before = Date.now();
    const r = await scan(t.t.organizer, ev.id, { token, mode: 'check_in' });
    expect(r.status).toBe(200);
    expect(r.body.data.attendee.name).toBe(people[0]!.user.name);
    expect(r.body.data.record.state).toBe('checked_in');
    expect(r.body.data.record.isLate).toBe(false);
    const rec = await AttendanceRecord.findOne({ eventId: ev._id });
    expect(+rec!.checkedInAt! >= before - 1000).toBe(true);
    expect(rec!.method).toBe('qr');
    expect(String(rec!.scannedBy)).toBe(String(t.organizer._id));
    await new Promise((res) => setTimeout(res, 100));
    expect(await Notification.countDocuments({ userId: people[0]!.user._id, type: 'attendance_checkin' })).toBe(1);
    expect(await AuditLog.countDocuments({ action: 'attendance.check_in', entityId: rec!.id })).toBe(1);
  });

  it('marks late arrivals using the configured threshold (and honours a per-session override)', async () => {
    const { t, ev, people } = await scenario(2);
    await startEvent(ev, { startMinAgo: 30 }); // default threshold 15 min -> late by ~15 min
    const [a, b] = [await tokenOf(people[0]!, ev.id), await tokenOf(people[1]!, ev.id)];
    const late = await scan(t.t.organizer, ev.id, { token: a, mode: 'check_in' });
    expect(late.body.data.record.isLate).toBe(true);
    expect(late.body.data.record.lateByMinutes).toBeGreaterThanOrEqual(14);
    expect((await AttendanceRecord.findOne({ eventId: ev._id }))!.status).toBe('late');
    // Widen the threshold through the settings API: the next arrival is on time.
    const s = await request(app).patch(`${API}/attendance/events/${ev.id}/settings`).set(bearer(t.t.organizer)).send({ lateThresholdMinutes: 60 });
    expect(s.status).toBe(200);
    expect((await scan(t.t.organizer, ev.id, { token: b, mode: 'check_in' })).body.data.record.isLate).toBe(false);
  });

  it('rejects duplicate check-ins, and a retry with the same scan id is idempotent', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    const token = await tokenOf(people[0]!, ev.id);
    const id = 'scan-abcdef123456';
    const first = await scan(t.t.organizer, ev.id, { token, mode: 'check_in', clientScanId: id });
    const retry = await scan(t.t.organizer, ev.id, { token, mode: 'check_in', clientScanId: id });
    expect(first.status).toBe(200);
    expect(retry.status).toBe(200);
    expect(retry.body.data.replayed).toBe(true);
    const dup = await scan(t.t.organizer, ev.id, { token, mode: 'check_in', clientScanId: 'another-scan-0001' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE_CHECK_IN');
    expect(dup.body.error.details.record.checkedInAt).toBeTruthy();
    expect(await AttendanceRecord.countDocuments({ eventId: ev._id })).toBe(1);
  });

  it('enforces the check-in → check-out sequence', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    const token = await tokenOf(people[0]!, ev.id);
    const early = await scan(t.t.organizer, ev.id, { token, mode: 'check_out' });
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('NOT_CHECKED_IN');
    expect(await AttendanceRecord.countDocuments({ eventId: ev._id })).toBe(0); // a refused checkout must not create anything
    await scan(t.t.organizer, ev.id, { token, mode: 'check_in' });
    const out = await scan(t.t.organizer, ev.id, { token, mode: 'check_out' });
    expect(out.status).toBe(200);
    expect(out.body.data.record.state).toBe('checked_out');
    const again = await scan(t.t.organizer, ev.id, { token, mode: 'check_out' });
    expect(again.body.error.code).toBe('ALREADY_CHECKED_OUT');
    const rec = await AttendanceRecord.findOne({ eventId: ev._id });
    expect(+rec!.checkedOutAt! >= +rec!.checkedInAt!).toBe(true);
    // Check-in again after check-out is still a duplicate for the same session.
    expect((await scan(t.t.organizer, ev.id, { token, mode: 'check_in' })).body.error.code).toBe('DUPLICATE_CHECK_IN');
  });

  it.each([
    ['malformed', 'hello'],
    ['well-formed but unknown', `cx1.${'A'.repeat(43)}`],
  ])('rejects an invalid token (%s)', async (_n, token) => {
    const { t, ev } = await scenario(0);
    await startEvent(ev);
    const r = await scan(t.t.organizer, ev.id, { token: token.length < 10 ? token.padEnd(12, 'x') : token, mode: 'check_in' });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('INVALID_PASS');
  });

  it('rejects expired and not-yet-valid passes', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    const token = await tokenOf(people[0]!, ev.id);
    await QrCredential.updateOne({ eventId: ev._id }, { $set: { expiresAt: new Date(Date.now() - MIN) } });
    expect((await scan(t.t.organizer, ev.id, { token, mode: 'check_in' })).body.error.code).toBe('PASS_EXPIRED');
    await QrCredential.updateOne({ eventId: ev._id }, { $set: { expiresAt: new Date(Date.now() + 60 * MIN), validFrom: new Date(Date.now() + 30 * MIN) } });
    expect((await scan(t.t.organizer, ev.id, { token, mode: 'check_in' })).body.error.code).toBe('PASS_NOT_YET_VALID');
    expect(await AttendanceRecord.countDocuments({ eventId: ev._id })).toBe(0);
  });

  it('rejects cancelled / removed registrations even if the pass itself is still active', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    const token = await tokenOf(people[0]!, ev.id);
    await Registration.updateOne({ eventId: ev._id }, { $set: { status: 'cancelled' } }); // simulate a path that bypassed the revoke hook
    const r = await scan(t.t.organizer, ev.id, { token, mode: 'check_in' });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('REGISTRATION_INACTIVE');
    expect(await AttendanceRecord.countDocuments({ eventId: ev._id })).toBe(0);
  });

  it('refuses suspended users', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    const token = await tokenOf(people[0]!, ev.id);
    await people[0]!.user.constructor.updateOne({ _id: people[0]!.user._id }, { $set: { status: 'suspended' } });
    expect((await scan(t.t.organizer, ev.id, { token, mode: 'check_in' })).body.error.code).toBe('REGISTRATION_INACTIVE');
  });

  it('only allows scanning while the event is ongoing', async () => {
    const { t, ev, people } = await scenario(1);
    const tokenless = await scan(t.t.organizer, ev.id, { token: `cx1.${'B'.repeat(43)}`, mode: 'check_in' });
    expect(tokenless.status).toBe(409);
    expect(tokenless.body.error.code).toBe('EVENT_NOT_ONGOING');
    await startEvent(ev);
    const token = await tokenOf(people[0]!, ev.id);
    await Event.updateOne({ _id: ev._id }, { $set: { status: 'completed' } });
    expect((await scan(t.t.organizer, ev.id, { token, mode: 'check_in' })).body.error.code).toBe('EVENT_NOT_ONGOING');
  });

  it('enforces authorization: students, judges, anonymous users and other tenants cannot scan', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    const token = await tokenOf(people[0]!, ev.id);
    const body = { token, mode: 'check_in' };
    expect((await scan(people[0]!.token, ev.id, body)).status).toBe(403); // the pass owner cannot self-check-in
    expect((await scan(t.t.judge, ev.id, body)).status).toBe(403);
    expect((await request(app).post(`${API}/attendance/events/${ev.id}/scan`).send(body)).status).toBe(401);
    const other = await makeTenant();
    expect((await scan(other.t.organizer, ev.id, body)).status).toBe(404);
    expect((await scan(other.t.admin, ev.id, body)).status).toBe(404);
    // An organizer of the SAME college who is not assigned to this event is refused too.
    const unassigned = await makeUser({ role: 'organizer', collegeId: t.college._id });
    expect((await scan(await tokenFor(unassigned), ev.id, body)).status).toBe(404);
    expect(await AttendanceRecord.countDocuments({ eventId: ev._id })).toBe(0);
  });

  it('validates the request body strictly', async () => {
    const { t, ev } = await scenario(0);
    await startEvent(ev);
    expect((await scan(t.t.organizer, ev.id, { token: 'x', mode: 'check_in' })).status).toBe(400);
    expect((await scan(t.t.organizer, ev.id, { token: 'y'.repeat(20), mode: 'sideways' })).status).toBe(400);
    expect((await scan(t.t.organizer, ev.id, { token: 'y'.repeat(20), mode: 'check_in', extra: 1 })).status).toBe(400);
    expect((await scan(t.t.organizer, 'not-an-id', { token: 'y'.repeat(20), mode: 'check_in' })).status).toBe(400);
  });

  it('writes failed scans to the audit log without ever storing the token', async () => {
    const { t, ev } = await scenario(0);
    await startEvent(ev);
    const token = `cx1.${'C'.repeat(43)}`;
    await scan(t.t.organizer, ev.id, { token, mode: 'check_in' });
    const log = await AuditLog.findOne({ action: 'attendance.scan.rejected', entityId: ev.id });
    expect(log!.outcome).toBe('failure');
    expect(JSON.stringify(log!.toJSON())).not.toContain(token);
  });
});

describe('concurrency', () => {
  it('20 simultaneous scans of one pass produce exactly one check-in', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    const token = await tokenOf(people[0]!, ev.id);
    const results = await Promise.all(Array.from({ length: 20 }, () => scan(t.t.organizer, ev.id, { token, mode: 'check_in' })));
    const ok = results.filter((r) => r.status === 200);
    const dup = results.filter((r) => r.status === 409 && r.body.error.code === 'DUPLICATE_CHECK_IN');
    expect(ok).toHaveLength(1);
    expect(dup).toHaveLength(19);
    expect(await AttendanceRecord.countDocuments({ eventId: ev._id })).toBe(1);
    expect(await AuditLog.countDocuments({ action: 'attendance.check_in', 'metadata.eventId': ev.id })).toBe(1);
    expect(await Notification.countDocuments({ userId: people[0]!.user._id, type: 'attendance_checkin' })).toBe(1);
  });

  it('20 simultaneous check-outs produce exactly one check-out', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    const token = await tokenOf(people[0]!, ev.id);
    await scan(t.t.organizer, ev.id, { token, mode: 'check_in' });
    const results = await Promise.all(Array.from({ length: 20 }, () => scan(t.t.organizer, ev.id, { token, mode: 'check_out' })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.body?.error?.code === 'ALREADY_CHECKED_OUT')).toHaveLength(19);
  });

  it('different students scanned at the same instant all succeed independently', async () => {
    const { t, ev, people } = await scenario(12);
    await startEvent(ev);
    const tokens = await Promise.all(people.map((p) => tokenOf(p, ev.id)));
    const results = await Promise.all(tokens.map((token) => scan(t.t.organizer, ev.id, { token, mode: 'check_in' })));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(await AttendanceRecord.countDocuments({ eventId: ev._id })).toBe(12);
  });
});
