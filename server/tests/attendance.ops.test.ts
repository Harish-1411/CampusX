import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { REPORT_TYPES } from '@campusx/shared';
import { createApp } from '../src/app';
import { AttendanceRecord, AuditLog, Event, EventSession, Notification, Registration, User } from '../src/models';
import { API, MIN, app, bearer, makeEvent, makeStudent, makeTenant, makeUser, registerFor, scan, scenario, startEvent, tokenOf, tokenFor } from './attendance.helpers';

const A = `${API}/attendance`;
const get = (token: string, path: string) => request(app).get(`${A}${path}`).set(bearer(token));
const send = (method: 'post' | 'patch' | 'delete', token: string, path: string, body?: unknown) => (request(app) as any)[method](`${A}${path}`).set(bearer(token)).send(body ?? {});
const at = (minFromNow: number) => new Date(Date.now() + minFromNow * MIN).toISOString();
const binary = (res: any, cb: (e: Error | null, b: Buffer) => void) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); };

describe('sessions and multi-session attendance', () => {
  it('creates exactly one implicit default session, even under concurrent first access', async () => {
    const { t, ev } = await scenario(0);
    await startEvent(ev);
    const rs = await Promise.all(Array.from({ length: 6 }, () => get(t.t.organizer, `/events/${ev.id}/sessions`)));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    expect(await EventSession.countDocuments({ eventId: ev._id })).toBe(1);
    expect(rs[0]!.body.data[0].isDefault).toBe(true);
  });

  it('validates session times and permissions, and keeps tenants apart', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    const ok = await send('post', t.t.organizer, `/events/${ev.id}/sessions`, { title: 'Keynote', startAt: at(10), endAt: at(60) });
    expect(ok.status).toBe(201);
    expect(ok.body.data.windows.checkInOpensAt).toBeTruthy();
    expect((await send('post', t.t.organizer, `/events/${ev.id}/sessions`, { title: 'Backwards', startAt: at(60), endAt: at(10) })).status).toBe(400);
    expect((await send('post', t.t.organizer, `/events/${ev.id}/sessions`, { title: 'Outside', startAt: at(10), endAt: at(60 * 20) })).status).toBe(400); // beyond event end
    expect((await send('post', t.t.organizer, `/events/${ev.id}/sessions`, { title: 'Bad window', startAt: at(10), endAt: at(60), checkInOpensAt: at(50), checkInClosesAt: at(20) })).status).toBe(400);
    expect((await send('post', people[0]!.token, `/events/${ev.id}/sessions`, { title: 'Student', startAt: at(10), endAt: at(60) })).status).toBe(403);
    const other = await makeTenant();
    expect((await send('post', other.t.organizer, `/events/${ev.id}/sessions`, { title: 'Foreign', startAt: at(10), endAt: at(60) })).status).toBe(404);
    expect((await send('patch', other.t.organizer, `/sessions/${ok.body.data.id}`, { title: 'Hijack' })).status).toBe(404);
    expect((await send('patch', t.t.organizer, `/sessions/${ok.body.data.id}`, { title: 'Opening keynote', lateThresholdMinutes: 5 })).body.data.title).toBe('Opening keynote');
  });

  it('tracks attendance per session: same student, different sessions OK; same session twice is a duplicate', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    const s1 = (await send('post', t.t.organizer, `/events/${ev.id}/sessions`, { title: 'Morning', startAt: at(-4), endAt: at(60) })).body.data;
    const s2 = (await send('post', t.t.organizer, `/events/${ev.id}/sessions`, { title: 'Afternoon', startAt: at(-3), endAt: at(120) })).body.data;
    const token = await tokenOf(people[0]!, ev.id);

    const ambiguous = await scan(t.t.organizer, ev.id, { token, mode: 'check_in' });
    expect(ambiguous.status).toBe(409);
    expect(ambiguous.body.error.code).toBe('SESSION_REQUIRED');
    expect(ambiguous.body.error.details.sessions).toHaveLength(2);

    expect((await scan(t.t.organizer, ev.id, { token, mode: 'check_in', sessionId: s1.id })).status).toBe(200);
    expect((await scan(t.t.organizer, ev.id, { token, mode: 'check_in', sessionId: s1.id })).body.error.code).toBe('DUPLICATE_CHECK_IN');
    expect((await scan(t.t.organizer, ev.id, { token, mode: 'check_in', sessionId: s2.id })).status).toBe(200);
    expect((await scan(t.t.organizer, ev.id, { token, mode: 'check_out', sessionId: s1.id })).status).toBe(200);
    expect(await AttendanceRecord.countDocuments({ eventId: ev._id, userId: people[0]!.user._id })).toBe(2);

    const mine = (await get(people[0]!.token, '/my-attendance')).body.data.items[0];
    expect(mine.sessions.map((s: any) => s.state)).toEqual(['checked_out', 'checked_in']);
    expect(mine.percentage).toBe(100);
    const summary = (await get(t.t.organizer, `/events/${ev.id}/summary`)).body.data;
    expect(summary.sessions.map((s: any) => [s.title, s.checkedIn, s.checkedOut])).toEqual([['Morning', 1, 1], ['Afternoon', 1, 0]]);
    expect(summary.totals.sessionParticipationPercentage).toBe(100);
  });

  it('a session id from another event cannot be used', async () => {
    const { t, ev, people } = await scenario(1);
    const other = await makeEvent(t);
    await startEvent(ev); await startEvent(other);
    const foreign = (await send('post', t.t.organizer, `/events/${other.id}/sessions`, { title: 'Other', startAt: at(-3), endAt: at(60) })).body.data;
    const token = await tokenOf(people[0]!, ev.id);
    expect((await scan(t.t.organizer, ev.id, { token, mode: 'check_in', sessionId: foreign.id })).status).toBe(404);
  });

  it('enforces check-in/check-out windows, closed sessions and "no active session"', async () => {
    const { t, ev, people } = await scenario(4);
    await startEvent(ev, { startMinAgo: 180 });
    const tokens = await Promise.all(people.map((p) => tokenOf(p, ev.id)));
    const future = (await send('post', t.t.organizer, `/events/${ev.id}/sessions`, { title: 'Later', startAt: at(90), endAt: at(150) })).body.data;
    expect((await scan(t.t.organizer, ev.id, { token: tokens[0]!, mode: 'check_in', sessionId: future.id })).body.error.code).toBe('CHECKIN_NOT_OPEN');
    expect((await scan(t.t.organizer, ev.id, { token: tokens[0]!, mode: 'check_in' })).body.error.code).toBe('NO_ACTIVE_SESSION');

    const past = (await send('post', t.t.organizer, `/events/${ev.id}/sessions`, { title: 'Earlier', startAt: at(-170), endAt: at(-100) })).body.data;
    expect((await scan(t.t.organizer, ev.id, { token: tokens[1]!, mode: 'check_in', sessionId: past.id })).body.error.code).toBe('CHECKIN_CLOSED');

    const live = (await send('post', t.t.organizer, `/events/${ev.id}/sessions`, { title: 'Live', startAt: at(-60), endAt: at(60), checkOutClosesAt: at(90) })).body.data;
    expect((await scan(t.t.organizer, ev.id, { token: tokens[2]!, mode: 'check_in', sessionId: live.id })).status).toBe(200);
    await send('patch', t.t.organizer, `/sessions/${live.id}`, { checkOutClosesAt: at(-1), checkOutOpensAt: at(-30) });
    expect((await scan(t.t.organizer, ev.id, { token: tokens[2]!, mode: 'check_out', sessionId: live.id })).body.error.code).toBe('CHECKOUT_CLOSED');

    await send('patch', t.t.organizer, `/sessions/${live.id}`, { status: 'closed' });
    expect((await scan(t.t.organizer, ev.id, { token: tokens[3]!, mode: 'check_in', sessionId: live.id })).body.error.code).toBe('SESSION_CLOSED');
  });

  it('refuses to delete a session that has attendance, but deletes an empty one', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    const s = (await send('post', t.t.organizer, `/events/${ev.id}/sessions`, { title: 'Only', startAt: at(-4), endAt: at(60) })).body.data;
    const spare = (await send('post', t.t.organizer, `/events/${ev.id}/sessions`, { title: 'Spare', startAt: at(30), endAt: at(90) })).body.data;
    await scan(t.t.organizer, ev.id, { token: await tokenOf(people[0]!, ev.id), mode: 'check_in', sessionId: s.id });
    expect((await send('delete', t.t.organizer, `/sessions/${s.id}`)).status).toBe(409);
    expect((await send('delete', t.t.organizer, `/sessions/${spare.id}`)).status).toBe(200);
  });

  it('keeps passes in step with the schedule when sessions change', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    await tokenOf(people[0]!, ev.id);
    const before = (await get(people[0]!.token, `/events/${ev.id}/my-pass`)).body.data.pass.expiresAt;
    await send('patch', t.t.organizer, `/events/${ev.id}/settings`, { checkOutGraceMinutes: 600 });
    const after = (await get(people[0]!.token, `/events/${ev.id}/my-pass`)).body.data.pass.expiresAt;
    expect(+new Date(after)).toBeGreaterThan(+new Date(before));
  });
});

describe('manual attendance', () => {
  it('lets organizers check a person in/out with a mandatory reason, recorded and audited', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    const reg = await Registration.findOne({ eventId: ev._id });
    const body = (reason: string) => ({ registrationId: reg!.id, reason });
    expect((await send('post', t.t.organizer, `/events/${ev.id}/manual-check-in`, body('no'))).status).toBe(400);
    expect((await send('post', t.t.organizer, `/events/${ev.id}/manual-check-out`, body('Phone battery died'))).body.error.code).toBe('NOT_CHECKED_IN');
    const ci = await send('post', t.t.organizer, `/events/${ev.id}/manual-check-in`, body('Phone battery died'));
    expect(ci.status).toBe(200);
    const rec = await AttendanceRecord.findOne({ eventId: ev._id });
    expect(rec!.method).toBe('manual');
    expect(rec!.manuallyUpdated).toBe(true);
    expect(rec!.corrections[0]!.reason).toBe('Phone battery died');
    expect(String(rec!.corrections[0]!.by)).toBe(String(t.organizer._id));
    expect((await send('post', t.t.organizer, `/events/${ev.id}/manual-check-in`, body('Trying twice'))).body.error.code).toBe('DUPLICATE_CHECK_IN');
    expect((await send('post', t.t.organizer, `/events/${ev.id}/manual-check-out`, body('Left early'))).status).toBe(200);
    expect((await AuditLog.find({ action: /^attendance\.manual_/ })).map((a) => a.action).sort()).toEqual(['attendance.manual_check_in', 'attendance.manual_check_out']);
    expect((await get(t.t.organizer, `/events/${ev.id}/attendees/${reg!.id}`)).body.data.sessions[0].corrections).toHaveLength(2);
    void people;
  });

  it('is organizer-only, tenant-scoped, and refuses cancelled registrations and non-running events', async () => {
    const { t, ev, people } = await scenario(2);
    const regs = await Registration.find({ eventId: ev._id });
    const b = (r: any) => ({ registrationId: r.id, reason: 'Gate scanner offline' });
    expect((await send('post', t.t.organizer, `/events/${ev.id}/manual-check-in`, b(regs[0]))).status).toBe(409); // not ongoing yet
    await startEvent(ev);
    expect((await send('post', people[0]!.token, `/events/${ev.id}/manual-check-in`, b(regs[0]))).status).toBe(403);
    expect((await send('post', t.t.judge, `/events/${ev.id}/manual-check-in`, b(regs[0]))).status).toBe(403);
    const other = await makeTenant();
    expect((await send('post', other.t.organizer, `/events/${ev.id}/manual-check-in`, b(regs[0]))).status).toBe(404);
    await Registration.updateOne({ _id: regs[1]!._id }, { $set: { status: 'cancelled' } });
    expect((await send('post', t.t.organizer, `/events/${ev.id}/manual-check-in`, b(regs[1]))).body.error.code).toBe('REGISTRATION_INACTIVE');
    // A registration of ANOTHER event cannot be smuggled in.
    const otherEv = await makeEvent(t); const s = await makeStudent(t.college._id); await registerFor(s.token, otherEv.id);
    const foreignReg = await Registration.findOne({ eventId: otherEv._id });
    expect((await send('post', t.t.organizer, `/events/${ev.id}/manual-check-in`, b(foreignReg))).status).toBe(404);
  });
});

describe('corrections', () => {
  async function checkedIn(startMinAgo = 40) {
    const s = await scenario(1);
    await startEvent(s.ev, { startMinAgo });
    const token = await tokenOf(s.people[0]!, s.ev.id);
    await scan(s.t.t.organizer, s.ev.id, { token, mode: 'check_in' });
    const rec = (await AttendanceRecord.findOne({ eventId: s.ev._id }))!;
    return { ...s, token, rec };
  }

  it('applies a correction, keeps full history, audits it and tells the student', async () => {
    const { t, ev, people, rec } = await checkedIn();
    expect(rec.status).toBe('late');
    const r = await send('patch', t.t.organizer, `/${rec.id}/correction`, { reason: 'Arrived on time, scanner lagged', status: 'present' });
    expect(r.status).toBe(200);
    const after = (await AttendanceRecord.findById(rec.id))!;
    expect(after.status).toBe('present');
    expect(after.isLate).toBe(false);
    expect(after.manuallyUpdated).toBe(true);
    expect(after.corrections).toHaveLength(1);
    expect(after.corrections[0]!.reason).toBe('Arrived on time, scanner lagged');
    expect(String(after.corrections[0]!.by)).toBe(String(t.organizer._id));
    expect(JSON.stringify(after.corrections[0]!.changes)).toContain('late');
    expect(await AuditLog.countDocuments({ action: 'attendance.correction', entityId: rec.id })).toBe(1);
    await new Promise((res) => setTimeout(res, 100));
    expect(await Notification.countDocuments({ userId: people[0]!.user._id, type: 'attendance_update' })).toBe(1);
    void ev;
  });

  it('validates corrections: reason, no-ops, impossible times and future times', async () => {
    const { t, rec } = await checkedIn(5);
    const patch = (b: unknown) => send('patch', t.t.organizer, `/${rec.id}/correction`, b);
    expect((await patch({ status: 'present' })).status).toBe(400); // no reason
    expect((await patch({ reason: 'ok?', status: 'present' })).status).toBe(400); // reason too short
    expect((await patch({ reason: 'Nothing to change here' })).status).toBe(400);
    expect((await patch({ reason: 'Same as before really', status: 'present' })).status).toBe(400); // no-op
    expect((await patch({ reason: 'Checkout before check-in', checkedOutAt: new Date(+rec.checkedInAt! - 60_000).toISOString() })).status).toBe(400);
    expect((await patch({ reason: 'Time travel attempt', checkedOutAt: at(500) })).status).toBe(400);
    expect((await patch({ reason: 'Unknown status value', status: 'teleported' })).status).toBe(400);
    expect((await patch({ reason: 'Extra field attempt', status: 'late', collegeId: 'x' })).status).toBe(400);
    expect((await AttendanceRecord.findById(rec.id))!.corrections).toHaveLength(0);
  });

  it('is organizer-only and tenant-isolated', async () => {
    const { t, people, rec } = await checkedIn(5);
    const body = { reason: 'Correcting a mistake', status: 'excused' };
    expect((await send('patch', people[0]!.token, `/${rec.id}/correction`, body)).status).toBe(403);
    expect((await send('patch', t.t.judge, `/${rec.id}/correction`, body)).status).toBe(403);
    const other = await makeTenant();
    expect((await send('patch', other.t.admin, `/${rec.id}/correction`, body)).status).toBe(404);
    expect((await send('patch', t.t.admin, `/${rec.id}/correction`, body)).status).toBe(200);
  });

  it('marking someone absent clears times, and a later real scan wins over the absent mark', async () => {
    const { t, ev, token, rec } = await checkedIn(5);
    await send('patch', t.t.organizer, `/${rec.id}/correction`, { reason: 'Marked by mistake', status: 'absent' });
    const absent = (await AttendanceRecord.findById(rec.id))!;
    expect(absent.status).toBe('absent');
    expect(absent.checkedInAt).toBeUndefined();
    const again = await scan(t.t.organizer, ev.id, { token, mode: 'check_in' });
    expect(again.status).toBe(200);
    const fin = (await AttendanceRecord.findById(rec.id))!;
    expect(fin.status).toBe('present');
    expect(fin.corrections.map((c) => c.action)).toEqual(['correction', 'scan_over_absent']);
    expect(await AttendanceRecord.countDocuments({ eventId: ev._id })).toBe(1);
  });

  it('concurrent corrections never lose an update: every success is in the history', async () => {
    const { t, rec } = await checkedIn(5);
    const rs = await Promise.all(['excused', 'absent', 'late', 'present'].map((status, i) => send('patch', t.t.organizer, `/${rec.id}/correction`, { reason: `Concurrent edit ${i}`, status })));
    const wins = rs.filter((r) => r.status === 200).length;
    expect(wins).toBeGreaterThanOrEqual(1);
    expect(rs.every((r) => [200, 400, 409].includes(r.status))).toBe(true);
    expect((await AttendanceRecord.findById(rec.id))!.corrections).toHaveLength(wins);
  });

  it('locks attendance once results are published', async () => {
    const { t, ev, rec } = await checkedIn(5);
    await Event.updateOne({ _id: ev._id }, { $set: { status: 'results_published' } });
    const r = await send('patch', t.t.organizer, `/${rec.id}/correction`, { reason: 'Too late to change', status: 'excused' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('EVENT_LOCKED');
  });
});

describe('dashboard, roster, history and reports', () => {
  async function populated() {
    const s = await scenario(6, { allowExternalColleges: true });
    await startEvent(s.ev);
    const { t, ev, people } = s;
    const tokens = await Promise.all(people.map((p) => tokenOf(p, ev.id)));
    for (const i of [0, 1, 2, 3]) await scan(t.t.organizer, ev.id, { token: tokens[i]!, mode: 'check_in' });
    await scan(t.t.organizer, ev.id, { token: tokens[2]!, mode: 'check_out' });
    const rec3 = (await AttendanceRecord.findOne({ eventId: ev._id, userId: people[3]!.user._id }))!;
    await send('patch', t.t.organizer, `/${rec3.id}/correction`, { reason: 'Arrived after the threshold', status: 'late' });
    await User.updateMany({ _id: { $in: [people[0]!.user._id, people[1]!.user._id] } }, { $set: { departmentId: t.dept._id } });
    return { ...s, tokens };
  }

  it('computes live totals, percentages, college and department breakdowns', async () => {
    const { t, ev } = await populated();
    const d = (await get(t.t.organizer, `/events/${ev.id}/summary`)).body.data;
    expect(d.totals).toMatchObject({ registered: 6, checkedIn: 4, checkedOut: 1, currentlyInside: 3, pending: 2, late: 1, absent: 0, percentage: 66.7, manuallyUpdated: 1 });
    expect(d.byCollege).toHaveLength(1);
    expect(d.byCollege[0]).toMatchObject({ registered: 6, attended: 4 });
    const dept = d.byDepartment.find((x: any) => x.name === t.dept.name);
    expect(dept).toMatchObject({ registered: 2, attended: 2, percentage: 100 });
    expect(d.byDepartment.find((x: any) => x.name === 'No department')).toMatchObject({ registered: 4, attended: 2 });
    expect(d.timeline.length).toBeGreaterThan(0);
    expect(d.recentActivity.length).toBe(4);
    expect(d.finalized).toBe(false);

    // Once the (only) session is closed, everyone who never came becomes "absent".
    const sid = (await get(t.t.organizer, `/events/${ev.id}/sessions`)).body.data[0].id;
    await send('patch', t.t.organizer, `/sessions/${sid}`, { status: 'closed' });
    const after = (await get(t.t.organizer, `/events/${ev.id}/summary`)).body.data;
    expect(after.totals).toMatchObject({ pending: 0, absent: 2 });
    expect(after.finalized).toBe(true);
  });

  it('breaks attendance down by participating college for external students', async () => {
    const t = await makeTenant();
    const ev = await makeEvent(t, { allowExternalColleges: true });
    const ext = await makeTenant();
    const ours = await makeStudent(t.college._id); const theirs = await makeStudent(ext.college._id);
    await registerFor(ours.token, ev.id); expect((await registerFor(theirs.token, ev.id)).status).toBe(201);
    await startEvent(ev);
    await scan(t.t.organizer, ev.id, { token: await tokenOf(theirs, ev.id), mode: 'check_in' });
    const d = (await get(t.t.organizer, `/events/${ev.id}/summary`)).body.data;
    expect(d.byCollege).toHaveLength(2);
    expect(d.byCollege.find((c: any) => c.name === ext.college.name)).toMatchObject({ registered: 1, attended: 1 });
    expect(d.byCollege.find((c: any) => c.name === t.college.name)).toMatchObject({ registered: 1, attended: 0 });
  });

  it('filters, searches and paginates the roster', async () => {
    const { t, ev, people } = await populated();
    const list = (q: string) => get(t.t.organizer, `/events/${ev.id}${q}`);
    const all = await list('?limit=2&page=2');
    expect(all.body.meta).toMatchObject({ total: 6, page: 2, limit: 2, totalPages: 3 });
    expect(all.body.data).toHaveLength(2);
    expect((await list('?state=pending')).body.data).toHaveLength(2);
    expect((await list('?state=checked_in')).body.data).toHaveLength(3);
    expect((await list('?state=checked_out')).body.data).toHaveLength(1);
    expect((await list('?state=late')).body.data).toHaveLength(1);
    expect((await list('?state=manual')).body.data).toHaveLength(1);
    const found = await list(`?search=${encodeURIComponent(people[1]!.user.email)}`);
    expect(found.body.data).toHaveLength(1);
    expect(found.body.data[0].name).toBe(people[1]!.user.name);
    expect((await list(`?departmentId=${t.dept.id}`)).body.data).toHaveLength(2);
    expect((await list('?state=nonsense')).status).toBe(400);
    expect((await list('?search=' + encodeURIComponent('.*'))).body.data).toHaveLength(0); // regex characters are escaped
  });

  it('denies roster, summary and detail to students, judges and other tenants', async () => {
    const { t, ev, people } = await populated();
    const reg = await Registration.findOne({ eventId: ev._id });
    const other = await makeTenant();
    for (const path of [`/events/${ev.id}`, `/events/${ev.id}/summary`, `/events/${ev.id}/history`, `/events/${ev.id}/sessions`, `/events/${ev.id}/attendees/${reg!.id}`, `/events/${ev.id}/lookup?q=abcd`]) {
      expect((await get(people[0]!.token, path)).status, `student ${path}`).toBe(403);
      expect((await get(t.t.judge, path)).status, `judge ${path}`).toBe(403);
      expect((await get(other.t.admin, path)).status, `foreign ${path}`).toBe(404);
    }
  });

  it('reports history by date', async () => {
    const { t, ev } = await populated();
    const days = (await get(t.t.organizer, `/events/${ev.id}/history?tz=UTC`)).body.data.days;
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({ checkIns: 4, checkOuts: 1 });
    const one = await get(t.t.organizer, `/events/${ev.id}/history?date=${days[0].date}&tz=UTC&limit=2`);
    expect(one.body.meta.total).toBe(4);
    expect(one.body.data).toHaveLength(2);
  });

  it('finds people for the manual fallback by pass code, registration id, roll number or name', async () => {
    const { t, ev, people } = await populated();
    const reg = await Registration.findOne({ eventId: ev._id, userId: people[4]!.user._id });
    const code = (await get(people[4]!.token, `/events/${ev.id}/my-pass`)).body.data.pass?.passCodeDisplay ?? (await request(app).post(`${A}/events/${ev.id}/qr`).set(bearer(people[4]!.token)).send({})).body.data.pass.passCodeDisplay;
    const find = async (q: string) => (await get(t.t.organizer, `/events/${ev.id}/lookup?q=${encodeURIComponent(q)}`)).body.data;
    expect((await find(code))[0].registrationId).toBe(reg!.id);
    expect((await find(code.toLowerCase().replace('-', '')))[0].registrationId).toBe(reg!.id);
    expect((await find(reg!.id))[0].registrationId).toBe(reg!.id);
    expect((await find(people[4]!.user.email))[0].name).toBe(people[4]!.user.name);
    expect(await find('ZZZZ-ZZZZ')).toEqual([]);
  });

  it('exports CSV and PDF for every report type, with injection protection and tenant scope', async () => {
    const { t, ev, people } = await populated();
    await User.updateOne({ _id: people[0]!.user._id }, { $set: { name: '=HYPERLINK("http://evil.example","x")' } });
    const reg = await Registration.findOne({ eventId: ev._id, userId: people[0]!.user._id });

    const csv = await get(t.t.organizer, `/events/${ev.id}/export?type=event&format=csv&tz=Asia/Kolkata`);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain('attachment');
    expect(csv.text.startsWith('\uFEFF')).toBe(true);
    expect(csv.text.split('\r\n').filter(Boolean)).toHaveLength(7); // header + 6 registrants
    expect(csv.text).toContain(`"'=HYPERLINK(""http://evil.example"",""x"")"`); // neutralised
    expect(csv.text).not.toContain(people[1]!.user.email); // email excluded by default
    expect(csv.text).toContain('Late');

    for (const type of REPORT_TYPES) {
      for (const format of ['csv', 'pdf'] as const) {
        const r = await request(app).get(`${A}/events/${ev.id}/export?type=${type}&format=${format}${type === 'student' ? `&registrationId=${reg!.id}` : ''}`).set(bearer(t.t.organizer)).buffer(true).parse(binary);
        expect(r.status, `${type}/${format}`).toBe(200);
        if (format === 'pdf') { expect(r.headers['content-type']).toBe('application/pdf'); expect((r.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-'); }
      }
    }
    const absentees = await get(t.t.organizer, `/events/${ev.id}/export?type=absentees&format=csv`);
    expect(absentees.text.split('\r\n').filter(Boolean)).toHaveLength(3); // header + 2 pending
    const late = await get(t.t.organizer, `/events/${ev.id}/export?type=late&format=csv`);
    expect(late.text.split('\r\n').filter(Boolean)).toHaveLength(2);

    // Email addresses: college admins only.
    expect((await get(t.t.organizer, `/events/${ev.id}/export?type=event&includeEmail=true`)).status).toBe(403);
    expect((await get(t.t.admin, `/events/${ev.id}/export?type=event&includeEmail=true`)).text).toContain(people[1]!.user.email);

    // Permissions and tenancy.
    expect((await get(people[0]!.token, `/events/${ev.id}/export?type=event`)).status).toBe(403);
    expect((await get(t.t.judge, `/events/${ev.id}/export?type=event`)).status).toBe(403);
    const other = await makeTenant();
    expect((await get(other.t.admin, `/events/${ev.id}/export?type=event`)).status).toBe(404);
    expect((await get(t.t.organizer, `/events/${ev.id}/export?type=student`)).status).toBe(400);
    expect((await get(t.t.organizer, `/events/${ev.id}/export?type=bogus`)).status).toBe(400);
    expect(await AuditLog.countDocuments({ action: 'attendance.export', entityId: ev.id })).toBeGreaterThan(10);
  });
});

describe('student attendance portal and privacy', () => {
  it('shows a student only their own attendance and exports only their own rows', async () => {
    const { t, ev, people } = await scenario(2);
    await startEvent(ev);
    const [a, b] = [await tokenOf(people[0]!, ev.id), await tokenOf(people[1]!, ev.id)];
    await scan(t.t.organizer, ev.id, { token: a, mode: 'check_in' });
    await scan(t.t.organizer, ev.id, { token: b, mode: 'check_in' });
    const mine = await get(people[0]!.token, '/my-attendance');
    expect(mine.body.data.items).toHaveLength(1);
    expect(mine.body.data.items[0].sessions[0].state).toBe('checked_in');
    expect(mine.body.data.overall).toMatchObject({ events: 1, sessionsHeld: 1, sessionsAttended: 1, percentage: 100 });
    const blob = JSON.stringify(mine.body);
    for (const secret of [people[1]!.user.name, people[1]!.user.email, b]) expect(blob).not.toContain(secret);

    const csv = await get(people[0]!.token, '/my-attendance/export?format=csv');
    expect(csv.status).toBe(200);
    expect(csv.text).toContain(ev.title);
    expect(csv.text).not.toContain(people[1]!.user.name);
    const pdf = await request(app).get(`${A}/my-attendance/export?format=pdf`).set(bearer(people[0]!.token)).buffer(true).parse(binary);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect((await get(t.t.organizer, '/my-attendance')).status).toBe(403); // staff have no student portal
  });

  it('never exposes raw tokens or hashes through any organizer-facing endpoint', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    const token = await tokenOf(people[0]!, ev.id);
    await scan(t.t.organizer, ev.id, { token, mode: 'check_in' });
    const reg = await Registration.findOne({ eventId: ev._id });
    const bodies = await Promise.all([`/events/${ev.id}`, `/events/${ev.id}/summary`, `/events/${ev.id}/attendees/${reg!.id}`, `/events/${ev.id}/history`, `/events/${ev.id}/sessions`].map((p) => get(t.t.organizer, p)));
    const blob = JSON.stringify(bodies.map((b) => b.body));
    expect(blob).not.toContain(token);
    expect(blob).not.toMatch(/tokenHash|cx1\./);
  });
});

describe('notification centre', () => {
  it('lists, counts and marks only the caller’s own notifications', async () => {
    const { t, ev, people } = await scenario(2);
    await startEvent(ev);
    await scan(t.t.organizer, ev.id, { token: await tokenOf(people[0]!, ev.id), mode: 'check_in' });
    await new Promise((r) => setTimeout(r, 100));
    const N = (m: 'get' | 'post', token: string, path = '') => (request(app) as any)[m](`${API}/notifications${path}`).set(bearer(token)).send();
    const list = await N('get', people[0]!.token);
    expect(list.status).toBe(200);
    const mine = list.body.data.filter((n: any) => n.type === 'attendance_checkin');
    expect(mine).toHaveLength(1);
    expect(list.body.summary.unread).toBeGreaterThanOrEqual(1);
    expect((await N('get', people[1]!.token)).body.data.some((n: any) => n.type === 'attendance_checkin')).toBe(false);
    expect((await N('post', people[1]!.token, `/${mine[0].id}/read`)).status).toBe(404); // not yours
    expect((await N('post', people[0]!.token, `/${mine[0].id}/read`)).status).toBe(200);
    await N('post', people[0]!.token, '/read-all');
    expect((await N('get', people[0]!.token)).body.summary.unread).toBe(0);
    expect((await request(app).get(`${API}/notifications`)).status).toBe(401);
  });
});

describe('rate limiting of the scan APIs', () => {
  it('limits scans per signed-in user (not per IP) and is not throttled by the global per-IP limiter', async () => {
    const { t, ev } = await scenario(0);
    await startEvent(ev);
    const limited = createApp({ rateLimitEnabled: true, rateLimits: { scan: { windowMs: 60_000, max: 3 }, global: { windowMs: 60_000, max: 2 } } });
    const hit = (token: string) => request(limited).post(`${A}/events/${ev.id}/scan`).set(bearer(token)).send({ token: `cx1.${'D'.repeat(43)}`, mode: 'check_in' });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await hit(t.t.organizer)).status);
    expect(codes).toEqual([422, 422, 422, 429, 429]); // 5 requests > global max of 2, yet only the scan limiter bit
    expect((await hit(t.t.admin)).status).toBe(422); // a colleague behind the same IP has their own allowance
    const login = [];
    for (let i = 0; i < 3; i++) login.push((await request(limited).post(`${API}/auth/login`).send({ email: 'x@test.example', password: 'whatever' })).status);
    expect(login[2]).toBe(429); // control: the global limiter is active for other routes
  });
});
