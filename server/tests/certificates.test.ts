import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AuditLog, Certificate, CertificateTemplate, Notification } from '../src/models';
import { settleGamification } from '../src/modules/gamification/tracker';
import { API, app, bearer, completedScenario, issue, makeTenant, makeUser, attend, session, setEventStatus, tokenFor, register, makeEvent } from './slice7.helpers';

const eligibility = (token: string, eventId: string, qs = '') => request(app).get(`${API}/certificates/events/${eventId}/eligibility${qs}`).set(bearer(token));
const putTemplate = (token: string, eventId: string, type: string, body: Record<string, unknown>) => request(app).put(`${API}/certificates/events/${eventId}/template/${type}`).set(bearer(token)).send(body);
const validTemplate = (o: Record<string, unknown> = {}) => ({ title: 'Certificate of Participation', bodyText: 'has participated in {{event}} at {{college}}.', eligibility: { requireAttendance: true, minAttendancePercent: 0, minSessionsAttended: 1, includeLate: true }, ...o });

describe('certificate eligibility (verified data only)', () => {
  it('is eligible only with verified attendance on a completed event', async () => {
    const { t, ev, people } = await completedScenario(4);
    const s = await session(ev);
    await attend(ev, people[0]!.user, s, 'present');
    await attend(ev, people[1]!.user, s, 'late');
    await attend(ev, people[2]!.user, s, 'absent');
    const res = await eligibility(t.t.organizer, ev.id);
    expect(res.status).toBe(200);
    const by = Object.fromEntries(res.body.data.map((r: any) => [r.userId, r]));
    expect(by[people[0]!.user.id].eligible).toBe(true);
    expect(by[people[1]!.user.id].eligible).toBe(true); // late counts by default
    expect(by[people[2]!.user.id].eligible).toBe(false);
    expect(by[people[2]!.user.id].reasons.join()).toMatch(/No verified attendance/);
    expect(by[people[3]!.user.id].eligible).toBe(false);
    expect(res.body.summary).toMatchObject({ registered: 4, eligible: 2, issued: 0, pending: 2 });
  });

  it('excused records and unconfirmed registrations never qualify', async () => {
    const { t, ev, people } = await completedScenario(1);
    const s = await session(ev);
    await attend(ev, people[0]!.user, s, 'excused');
    const stranger = await makeUser({ role: 'student', collegeId: t.college._id });
    await attend(ev, stranger, s, 'present'); // attended but never registered
    const res = await eligibility(t.t.organizer, ev.id);
    expect(res.body.data).toHaveLength(1); // only confirmed registrants are listed
    expect(res.body.data[0].eligible).toBe(false);
    const r = await issue(t.t.organizer, ev.id, { type: 'participation', userIds: [stranger.id] });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('NOT_ELIGIBLE');
  });

  it('blocks issuing until the event is completed', async () => {
    const { t, ev, people } = await completedScenario(1);
    await attend(ev, people[0]!.user, await session(ev));
    await setEventStatus(ev, 'ongoing');
    const r = await issue(t.t.organizer, ev.id, { type: 'participation', userIds: [people[0]!.user.id] });
    expect(r.status).toBe(409);
    expect(r.body.error.message).toMatch(/not been completed/);
  });

  it('applies completion thresholds (attendance percentage and late handling)', async () => {
    const { t, ev, people } = await completedScenario(3);
    const s1 = await session(ev, 'Day 1'); const s2 = await session(ev, 'Day 2'); const s3 = await session(ev, 'Day 3'); const s4 = await session(ev, 'Day 4');
    for (const s of [s1, s2, s3]) await attend(ev, people[0]!.user, s, 'present'); // 3/4 = 75%
    await attend(ev, people[1]!.user, s1, 'present'); await attend(ev, people[1]!.user, s2, 'present'); // 50%
    for (const s of [s1, s2, s3, s4]) await attend(ev, people[2]!.user, s, 'late'); // 100% but all late
    let res = await eligibility(t.t.organizer, ev.id, '?type=completion');
    let by = Object.fromEntries(res.body.data.map((r: any) => [r.userId, r]));
    expect(by[people[0]!.user.id]).toMatchObject({ eligible: true, attendancePercent: 75 });
    expect(by[people[1]!.user.id].eligible).toBe(false);
    expect(by[people[1]!.user.id].reasons.join()).toMatch(/50% is below the required 75%/);
    expect(by[people[2]!.user.id].eligible).toBe(true);
    // Late sessions can be excluded by the template.
    const saved = await putTemplate(t.t.organizer, ev.id, 'completion', validTemplate({ title: 'Certificate of Completion', eligibility: { requireAttendance: true, minAttendancePercent: 75, minSessionsAttended: 1, includeLate: false } }));
    expect(saved.status).toBe(200);
    res = await eligibility(t.t.organizer, ev.id, '?type=completion');
    by = Object.fromEntries(res.body.data.map((r: any) => [r.userId, r]));
    expect(by[people[2]!.user.id].eligible).toBe(false);
  });

  it('registration-only rules need no attendance', async () => {
    const { t, ev, people } = await completedScenario(2);
    await putTemplate(t.t.organizer, ev.id, 'participation', validTemplate({ eligibility: { requireAttendance: false, minAttendancePercent: 0, minSessionsAttended: 0, includeLate: true } }));
    const res = await eligibility(t.t.organizer, ev.id);
    expect(res.body.data.every((r: any) => r.eligible)).toBe(true);
    expect(people).toHaveLength(2);
  });
});

describe('certificate templates', () => {
  it('returns built-in defaults until a template is saved, then the saved one', async () => {
    const { t, ev } = await completedScenario(0);
    const get = () => request(app).get(`${API}/certificates/events/${ev.id}/template/completion`).set(bearer(t.t.organizer));
    const d = await get();
    expect(d.body.data.template).toMatchObject({ isDefault: true, title: 'Certificate of Completion', active: true });
    expect(d.body.data.template.eligibility.minAttendancePercent).toBe(75);
    const saved = await putTemplate(t.t.organizer, ev.id, 'completion', validTemplate({ title: 'Course Completion', accentColor: '#0f766e', autoIssue: true }));
    expect(saved.body.data).toMatchObject({ isDefault: false, title: 'Course Completion', accentColor: '#0f766e', autoIssue: true });
    expect((await get()).body.data.template.title).toBe('Course Completion');
  });

  it('validates input: unknown placeholders, colours, ranges, extra fields', async () => {
    const { t, ev } = await completedScenario(0);
    const bad = async (patch: Record<string, unknown>) => (await putTemplate(t.t.organizer, ev.id, 'participation', validTemplate(patch))).status;
    expect(await bad({ bodyText: 'Dear {{recepient}}, well done at the event.' })).toBe(400);
    expect(await bad({ accentColor: 'red' })).toBe(400);
    expect(await bad({ title: 'x' })).toBe(400);
    expect(await bad({ eligibility: { requireAttendance: true, minAttendancePercent: 150, minSessionsAttended: 1, includeLate: true } })).toBe(400);
    expect(await bad({ collegeId: '507f1f77bcf86cd799439011' })).toBe(400);
    expect((await putTemplate(t.t.organizer, ev.id, 'winner', validTemplate())).status).toBe(400);
  });

  it('is limited to staff who manage the event, within their own college', async () => {
    const { t, ev } = await completedScenario(0);
    const other = await makeTenant();
    const otherOrganizer = await makeUser({ role: 'organizer', collegeId: t.college._id });
    expect((await putTemplate(t.t.student, ev.id, 'participation', validTemplate())).status).toBe(403);
    expect((await putTemplate(t.t.judge, ev.id, 'participation', validTemplate())).status).toBe(403);
    expect((await putTemplate(other.t.admin, ev.id, 'participation', validTemplate())).status).toBe(404); // other tenant
    expect((await putTemplate(await tokenFor(otherOrganizer), ev.id, 'participation', validTemplate())).status).toBe(404); // not assigned
    expect((await putTemplate(t.t.admin, ev.id, 'participation', validTemplate())).status).toBe(200);
  });

  it('audits template changes with what changed', async () => {
    const { t, ev } = await completedScenario(0);
    await putTemplate(t.t.admin, ev.id, 'participation', validTemplate());
    await putTemplate(t.t.admin, ev.id, 'participation', validTemplate({ title: 'Participation Award' }));
    const logs = await AuditLog.find({ entityType: 'CertificateTemplate', collegeId: t.college._id }).sort({ createdAt: 1 });
    expect(logs.map((l) => l.action)).toEqual(['certificate.template.create', 'certificate.template.update']);
    expect((logs[1]!.metadata as any).changed).toContain('title');
  });

  it('renders a watermarked sample PDF', async () => {
    const { t, ev } = await completedScenario(0);
    const res = await request(app).get(`${API}/certificates/events/${ev.id}/template/participation/preview.pdf`).set(bearer(t.t.organizer)).buffer(true).parse((r, cb) => { const c: Buffer[] = []; r.on('data', (d: Buffer) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });
});

describe('certificate issuance', () => {
  it('issues a certificate with a number, an unguessable code, a snapshot, a ready PDF, a notification and an audit entry', async () => {
    const { t, ev, people } = await completedScenario(1);
    await attend(ev, people[0]!.user, await session(ev));
    const res = await issue(t.t.organizer, ev.id, { type: 'participation', userIds: [people[0]!.user.id] });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ total: 1, issued: 1, alreadyIssued: 0, ineligible: 0, failed: 0 });
    const cert = (await Certificate.findOne({ userId: people[0]!.user._id }))!;
    expect(cert.certificateNumber).toMatch(new RegExp(`^CX-${new Date().getUTCFullYear()}-${t.college.code}-\\d{6}$`));
    expect(cert.verificationCode).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(cert).toMatchObject({ status: 'valid', type: 'participation', recipientName: people[0]!.user.name, eventName: ev.title, collegeName: t.college.name });
    expect(cert.generation).toMatchObject({ status: 'ready', attempts: 1 });
    expect(cert.generation!.sha256).toHaveLength(64);
    expect(cert.basis).toMatchObject({ attendedSessions: 1, totalSessions: 1, attendancePercent: 100 });
    expect(cert.bodyText).toContain(ev.title);
    expect(cert.bodyText).not.toContain('{{');
    expect(String(cert.issuedBy)).toBe(String(t.organizer._id));

    const n = await Notification.find({ userId: people[0]!.user._id, type: 'certificate_issued' });
    expect(n).toHaveLength(1);
    expect(n[0]!.link).toBe('/app/certificates');
    const log = await AuditLog.findOne({ action: 'certificate.issue', entityId: cert.id });
    expect(log).toBeTruthy();
    expect(log!.actorId!.toString()).toBe(String(t.organizer._id));
    expect((log!.metadata as any).certificateNumber).toBe(cert.certificateNumber);
    await settleGamification();
  });

  it('never issues twice for the same student, event and type — not even under 12 simultaneous requests', async () => {
    const { t, ev, people } = await completedScenario(1);
    await attend(ev, people[0]!.user, await session(ev));
    const results = await Promise.all(Array.from({ length: 12 }, () => issue(t.t.organizer, ev.id, { type: 'participation', userIds: [people[0]!.user.id] })));
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect(results.reduce((n, r) => n + r.body.data.issued, 0)).toBe(1);
    expect(results.reduce((n, r) => n + r.body.data.alreadyIssued, 0)).toBe(11);
    expect(await Certificate.countDocuments({ userId: people[0]!.user._id, status: 'valid' })).toBe(1);
    expect(await Notification.countDocuments({ userId: people[0]!.user._id, type: 'certificate_issued' })).toBe(1);
    await settleGamification();
  });

  it('issues different types independently', async () => {
    const { t, ev, people } = await completedScenario(1);
    await attend(ev, people[0]!.user, await session(ev));
    await issue(t.t.organizer, ev.id, { type: 'participation', all: true });
    await issue(t.t.organizer, ev.id, { type: 'completion', all: true });
    expect(await Certificate.countDocuments({ userId: people[0]!.user._id, status: 'valid' })).toBe(2);
    await settleGamification();
  });

  it('bulk-issues to all eligible students and reports the rest', async () => {
    const { t, ev, people } = await completedScenario(5);
    const s = await session(ev);
    for (const p of people.slice(0, 3)) await attend(ev, p.user, s);
    const res = await issue(t.t.admin, ev.id, { type: 'participation', all: true });
    expect(res.body.data).toMatchObject({ total: 5, issued: 3, ineligible: 2, alreadyIssued: 0 });
    expect(res.body.data.results.filter((r: any) => r.status === 'ineligible').every((r: any) => r.reasons.length > 0)).toBe(true);
    const again = await issue(t.t.admin, ev.id, { type: 'participation', all: true });
    expect(again.body.data).toMatchObject({ issued: 0, alreadyIssued: 3, ineligible: 2 });
    const numbers = (await Certificate.find({ eventId: ev._id })).map((c) => c.certificateNumber);
    expect(new Set(numbers).size).toBe(3);
    expect(await AuditLog.countDocuments({ action: 'certificate.issue.bulk', entityId: ev.id })).toBe(2);
    await settleGamification();
  });

  it('refuses a switched-off template and malformed requests', async () => {
    const { t, ev, people } = await completedScenario(1);
    await attend(ev, people[0]!.user, await session(ev));
    await putTemplate(t.t.admin, ev.id, 'participation', validTemplate({ active: false }));
    expect((await issue(t.t.admin, ev.id, { type: 'participation', all: true })).body.error.code).toBe('TEMPLATE_DISABLED');
    expect((await issue(t.t.admin, ev.id, { type: 'winner', all: true })).status).toBe(400);
    expect((await issue(t.t.admin, ev.id, { type: 'completion' })).status).toBe(400);
    expect((await issue(t.t.admin, ev.id, { type: 'completion', all: true, userIds: [people[0]!.user.id] })).status).toBe(400);
    expect((await issue(t.t.admin, ev.id, { type: 'completion', userIds: ['nope'] })).status).toBe(400);
  });

  it('auto-issues when the event is marked completed (template with auto-issue)', async () => {
    const { t, ev, people } = await completedScenario(2, { status: 'ongoing' });
    const s = await session(ev);
    await attend(ev, people[0]!.user, s);
    await putTemplate(t.t.admin, ev.id, 'participation', validTemplate({ autoIssue: true }));
    const done = await request(app).post(`${API}/events/${ev.id}/transition`).set(bearer(t.t.admin)).send({ action: 'complete' });
    expect(done.status).toBe(200);
    await settleGamification();
    const certs = await Certificate.find({ eventId: ev._id });
    expect(certs).toHaveLength(1);
    expect(String(certs[0]!.userId)).toBe(people[0]!.user.id);
    expect(await AuditLog.countDocuments({ action: 'certificate.issue.auto', entityId: ev.id })).toBe(1);
    const log = await AuditLog.findOne({ action: 'certificate.issue', entityId: certs[0]!.id });
    expect(log!.actorId).toBeNull(); // system actor
  });
});

describe('certificate access and downloads', () => {
  async function issued() {
    const s = await completedScenario(2);
    await attend(s.ev, s.people[0]!.user, await session(s.ev));
    await issue(s.t.t.admin, s.ev.id, { type: 'participation', all: true });
    await settleGamification();
    const cert = (await Certificate.findOne({ userId: s.people[0]!.user._id }))!;
    return { ...s, cert };
  }
  const pdf = (token: string, id: string) => request(app).get(`${API}/certificates/${id}/download`).set(bearer(token)).buffer(true).parse((r, cb) => { const c: Buffer[] = []; r.on('data', (d: Buffer) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });

  it('lets a student list, view and download only their own certificate', async () => {
    const { people, cert } = await issued();
    const list = await request(app).get(`${API}/certificates/mine`).set(bearer(people[0]!.token));
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].certificateNumber).toBe(cert.certificateNumber);
    expect(list.body.data[0].verificationCode).toBeUndefined(); // lists never carry the code
    const detail = await request(app).get(`${API}/certificates/${cert.id}`).set(bearer(people[0]!.token));
    expect(detail.body.data.verificationCode).toBe(cert.verificationCode);
    expect(detail.body.data.verifyUrl).toMatch(/\/verify\/[A-Za-z0-9_-]{22}$/);
    expect(detail.body.data.revokeReason).toBeUndefined();
    expect(detail.body.data.history).toBeUndefined();
    const file = await pdf(people[0]!.token, cert.id);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.headers['content-disposition']).toContain(`certificate-${cert.certificateNumber}.pdf`);
    expect((file.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect(await AuditLog.countDocuments({ action: 'certificate.download', entityId: cert.id })).toBe(1);
  });

  it('hides certificates from other students (404, never 403), other tenants and anonymous callers', async () => {
    const { people, cert } = await issued();
    const other = await makeTenant();
    expect((await request(app).get(`${API}/certificates/${cert.id}`).set(bearer(people[1]!.token))).status).toBe(404);
    expect((await pdf(people[1]!.token, cert.id)).status).toBe(404);
    expect((await request(app).get(`${API}/certificates/${cert.id}`).set(bearer(other.t.admin))).status).toBe(404);
    expect((await pdf(other.t.admin, cert.id)).status).toBe(404);
    expect((await request(app).get(`${API}/certificates/${cert.id}`)).status).toBe(401);
    expect((await request(app).get(`${API}/certificates/mine`)).status).toBe(401);
    expect((await request(app).get(`${API}/certificates/mine`).set(bearer(other.t.admin))).status).toBe(403);
    expect((await request(app).get(`${API}/certificates/not-an-id`).set(bearer(people[0]!.token))).status).toBe(400);
    const mine1 = await request(app).get(`${API}/certificates/mine`).set(bearer(people[1]!.token));
    expect(mine1.body.data).toHaveLength(0);
  });

  it('lets staff of the issuing college download, and the unassigned organiser and judges not', async () => {
    const { t, cert } = await issued();
    const stranger = await makeUser({ role: 'organizer', collegeId: t.college._id });
    expect((await pdf(t.t.admin, cert.id)).status).toBe(200);
    expect((await pdf(t.t.organizer, cert.id)).status).toBe(200);
    expect((await pdf(await tokenFor(stranger), cert.id)).status).toBe(404);
    expect((await pdf(t.t.judge, cert.id)).status).toBe(403);
  });

  it('regenerates a failed PDF on download and records the new status', async () => {
    const { people, cert } = await issued();
    await Certificate.updateOne({ _id: cert._id }, { $set: { 'generation.status': 'failed', 'generation.error': 'boom' } });
    const file = await pdf(people[0]!.token, cert.id);
    expect(file.status).toBe(200);
    const fresh = (await Certificate.findById(cert._id))!;
    expect(fresh.generation!.status).toBe('ready');
    expect(fresh.generation!.error).toBeUndefined();
    expect(fresh.generation!.attempts).toBe(2);
  });

  it('produces identical bytes for the same certificate (stable checksum)', async () => {
    const { people, cert } = await issued();
    const a = (await pdf(people[0]!.token, cert.id)).body as Buffer;
    const b = (await pdf(people[0]!.token, cert.id)).body as Buffer;
    expect(a.equals(b)).toBe(true);
  });
});

describe('certificate search, filters and reports', () => {
  it('searches by number prefix, holder and event; filters by status/type/event; paginates; stays inside the tenant', async () => {
    const A = await completedScenario(3);
    const s = await session(A.ev);
    for (const p of A.people) await attend(A.ev, p.user, s);
    await issue(A.t.t.admin, A.ev.id, { type: 'participation', all: true });
    await issue(A.t.t.admin, A.ev.id, { type: 'completion', userIds: [A.people[0]!.user.id] });
    const B = await completedScenario(1);
    await attend(B.ev, B.people[0]!.user, await session(B.ev));
    await issue(B.t.t.admin, B.ev.id, { type: 'participation', all: true });
    await settleGamification();
    const list = (qs: string, token = A.t.t.admin) => request(app).get(`${API}/certificates${qs}`).set(bearer(token));

    expect((await list('')).body.meta.total).toBe(4);
    expect((await list('?type=completion')).body.data).toHaveLength(1);
    expect((await list(`?eventId=${A.ev.id}&limit=2&page=2`)).body.data).toHaveLength(2);
    const byName = await list(`?q=${encodeURIComponent(A.people[1]!.user.name.slice(0, 8))}`);
    expect(byName.body.data.some((c: any) => c.recipientName === A.people[1]!.user.name)).toBe(true);
    const num = (await Certificate.findOne({ userId: A.people[2]!.user._id, type: 'participation' }))!.certificateNumber;
    expect((await list(`?q=${num}`)).body.data).toHaveLength(1);
    expect((await list('?q=.*')).body.meta.total).toBe(0); // regex characters are escaped
    // another college's certificates are invisible, and a forged collegeId filter is ignored
    expect((await list(`?collegeId=${B.t.college.id}`)).body.meta.total).toBe(4);
    expect((await list(`?eventId=${B.ev.id}`)).body.meta.total).toBe(0);
    expect((await list('', B.t.t.admin)).body.meta.total).toBe(1);
    expect((await list('', A.t.t.student)).status).toBe(403);
    expect((await list('?status=weird')).status).toBe(400);
  });

  it('shows organisers only certificates of the events they manage; super admin gets read-only access', async () => {
    const A = await completedScenario(1);
    await attend(A.ev, A.people[0]!.user, await session(A.ev));
    const other = await makeUser({ role: 'organizer', collegeId: A.t.college._id });
    const ev2 = await makeEvent({ college: A.t.college, organizer: other }, { status: 'completed' }); // belongs to the OTHER organiser
    const s2 = await register(A.t, ev2);
    await attend(ev2, s2.user, await session(ev2));
    await issue(A.t.t.admin, A.ev.id, { type: 'participation', all: true });
    await issue(A.t.t.admin, ev2.id, { type: 'participation', all: true });
    await settleGamification();
    const get = (token: string, qs = '') => request(app).get(`${API}/certificates${qs}`).set(bearer(token));
    const mine = await get(A.t.t.organizer);
    expect(mine.body.meta.total).toBe(1);
    expect(mine.body.data[0].eventId).toBe(A.ev.id);
    expect((await get(A.t.t.organizer, `?eventId=${ev2.id}`)).body.meta.total).toBe(0); // someone else's event
    expect((await get(await tokenFor(other))).body.data[0].eventId).toBe(ev2.id);
    expect((await get(A.t.t.admin)).body.meta.total).toBe(2);
    const sa = await tokenFor(await makeUser({ role: 'super_admin' }));
    expect((await get(sa)).body.meta.total).toBeGreaterThanOrEqual(2);
    expect((await get(sa, `?collegeId=${A.t.college.id}`)).body.meta.total).toBe(2);
    const id = mine.body.data[0].id;
    expect((await request(app).post(`${API}/certificates/${id}/revoke`).set(bearer(sa)).send({ reason: 'Platform override' })).status).toBe(403);
  });

  it('summarises certificates for reporting', async () => {
    const A = await completedScenario(2);
    const s = await session(A.ev);
    for (const p of A.people) await attend(A.ev, p.user, s);
    await issue(A.t.t.admin, A.ev.id, { type: 'participation', all: true });
    const c = (await Certificate.findOne({ userId: A.people[0]!.user._id }))!;
    await request(app).post(`${API}/certificates/${c.id}/revoke`).set(bearer(A.t.t.admin)).send({ reason: 'Issued in error' });
    await settleGamification();
    const rep = await request(app).get(`${API}/certificates/reports/summary`).set(bearer(A.t.t.admin));
    expect(rep.status).toBe(200);
    expect(rep.body.data.totals).toMatchObject({ valid: 1, revoked: 1, total: 2, generationFailed: 0 });
    expect(rep.body.data.byType).toEqual([{ type: 'participation', label: 'Participation', count: 1 }]);
    expect(rep.body.data.topEvents[0]).toMatchObject({ issued: 2, revoked: 1 });
    expect(rep.body.data.last30Days.reduce((n: number, d: any) => n + d.count, 0)).toBe(2);
  });
});

describe('revocation and reissue', () => {
  async function one() {
    const s = await completedScenario(1);
    await attend(s.ev, s.people[0]!.user, await session(s.ev));
    await issue(s.t.t.admin, s.ev.id, { type: 'participation', all: true });
    await settleGamification();
    return { ...s, cert: (await Certificate.findOne({ userId: s.people[0]!.user._id }))! };
  }
  const revoke = (token: string, id: string, body: Record<string, unknown> = { reason: 'Issued to the wrong student' }) => request(app).post(`${API}/certificates/${id}/revoke`).set(bearer(token)).send(body);

  it('revokes with reason, actor, timestamp, history, audit entry and a notification', async () => {
    const { t, cert, people } = await one();
    const res = await revoke(t.t.organizer, cert.id);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'revoked', revokeReason: 'Issued to the wrong student' });
    const row = (await Certificate.findById(cert._id))!;
    expect(row.status).toBe('revoked');
    expect(String(row.revokedBy)).toBe(String(t.organizer._id));
    expect(row.revokedAt).toBeInstanceOf(Date);
    expect(row.history.map((h) => h.action)).toEqual(['issued', 'revoked']);
    const log = await AuditLog.findOne({ action: 'certificate.revoke', entityId: cert.id });
    expect(log!.metadata).toMatchObject({ reason: 'Issued to the wrong student', certificateNumber: cert.certificateNumber });
    expect(await Notification.countDocuments({ userId: people[0]!.user._id, type: 'certificate_revoked' })).toBe(1);
  });

  it('needs a real reason, rejects double revocation (even in parallel) and is staff-only', async () => {
    const { t, cert, people } = await one();
    expect((await revoke(t.t.admin, cert.id, { reason: 'no' })).status).toBe(400);
    expect((await revoke(t.t.admin, cert.id, {})).status).toBe(400);
    expect((await revoke(people[0]!.token, cert.id)).status).toBe(403);
    const results = await Promise.all([revoke(t.t.admin, cert.id), revoke(t.t.organizer, cert.id), revoke(t.t.admin, cert.id)]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'ALREADY_REVOKED')).toBe(true);
    expect(await AuditLog.countDocuments({ action: 'certificate.revoke', entityId: cert.id })).toBe(1);
  });

  it('cannot revoke across tenants, as an unassigned organiser, or as super admin', async () => {
    const { t, cert } = await one();
    const other = await makeTenant();
    const stranger = await makeUser({ role: 'organizer', collegeId: t.college._id });
    const superAdmin = await makeUser({ role: 'super_admin' });
    expect((await revoke(other.t.admin, cert.id)).status).toBe(404);
    expect((await revoke(await tokenFor(stranger), cert.id)).status).toBe(404);
    expect((await revoke(await tokenFor(superAdmin), cert.id)).status).toBe(403);
    expect((await Certificate.findById(cert._id))!.status).toBe('valid');
    // ...but the platform admin can read it
    const read = await request(app).get(`${API}/certificates/${cert.id}`).set(bearer(await tokenFor(superAdmin)));
    expect(read.status).toBe(200);
  });

  it('blocks downloading a revoked certificate', async () => {
    const { t, cert, people } = await one();
    await revoke(t.t.admin, cert.id);
    const dl = await request(app).get(`${API}/certificates/${cert.id}/download`).set(bearer(people[0]!.token));
    expect(dl.status).toBe(409);
    expect(dl.body.error.code).toBe('CERTIFICATE_REVOKED');
    const mine = await request(app).get(`${API}/certificates/mine`).set(bearer(people[0]!.token));
    expect(mine.body.data[0].status).toBe('revoked');
    expect(mine.body.data[0].revokeReason).toBeUndefined();
  });

  it('allows a fresh issue after revocation (the partial unique index only guards valid certificates)', async () => {
    const { t, ev, cert, people } = await one();
    await revoke(t.t.admin, cert.id);
    const again = await issue(t.t.admin, ev.id, { type: 'participation', userIds: [people[0]!.user.id] });
    expect(again.body.data.issued).toBe(1);
    expect(await Certificate.countDocuments({ userId: people[0]!.user._id })).toBe(2);
    await settleGamification();
  });

  it('lets only a college admin reissue: old one revoked, new number and code, linked history', async () => {
    const { t, cert, people } = await one();
    const denied = await request(app).post(`${API}/certificates/${cert.id}/reissue`).set(bearer(t.t.organizer)).send({ reason: 'Name was misspelt' });
    expect(denied.status).toBe(403);
    expect(await AuditLog.countDocuments({ action: 'certificate.reissue', outcome: 'denied' })).toBeGreaterThan(0);
    await (await import('../src/models')).User.updateOne({ _id: people[0]!.user._id }, { $set: { name: 'Corrected Name' } });
    const res = await request(app).post(`${API}/certificates/${cert.id}/reissue`).set(bearer(t.t.admin)).send({ reason: 'Name was misspelt' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'valid', version: 2, recipientName: 'Corrected Name' });
    expect(res.body.data.certificateNumber).not.toBe(cert.certificateNumber);
    expect(res.body.data.verificationCode).not.toBe(cert.verificationCode);
    const old = (await Certificate.findById(cert._id))!;
    expect(old.status).toBe('revoked');
    expect(old.revokeReason).toMatch(/^Reissued: Name was misspelt/);
    expect(String(res.body.data.supersedes)).toBe(cert.id);
    expect(await Certificate.countDocuments({ userId: people[0]!.user._id, status: 'valid' })).toBe(1);
    expect(await AuditLog.countDocuments({ action: 'certificate.reissue', outcome: 'success', entityId: res.body.data.id })).toBe(1);
    await settleGamification();
  });

  it('two simultaneous reissues create exactly one valid certificate', async () => {
    const { t, cert, people } = await one();
    const rs = await Promise.all([1, 2, 3].map(() => request(app).post(`${API}/certificates/${cert.id}/reissue`).set(bearer(t.t.admin)).send({ reason: 'Corrections needed' })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await Certificate.countDocuments({ userId: people[0]!.user._id, status: 'valid' })).toBe(1);
    await settleGamification();
  });
});

describe('template storage', () => {
  it('keeps exactly one template per event and type', async () => {
    const { t, ev } = await completedScenario(0);
    await Promise.all([1, 2, 3].map(() => putTemplate(t.t.admin, ev.id, 'participation', validTemplate())));
    expect(await CertificateTemplate.countDocuments({ eventId: ev._id, type: 'participation' })).toBe(1);
  });
});
