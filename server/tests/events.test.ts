import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { AuditLog, Event, Notification, Registration, Team } from '../src/models';
import { API, DAY, app, bearer, eventBody, makeCollege, makeEvent, makeStudent, makeSuperAdmin, makeTenant, makeUser, registerFor, tokenFor, type Tenant, uid } from './helpers';

let A: Tenant;
let B: Tenant;
let root: Awaited<ReturnType<typeof makeSuperAdmin>>;
beforeAll(async () => {
  A = await makeTenant();
  B = await makeTenant();
  root = await makeSuperAdmin();
});

const create = (token: string, body: Record<string, unknown> = eventBody()) => request(app).post(`${API}/events`).set(bearer(token)).send(body);
const act = (token: string, id: string, action: string, note?: string) =>
  request(app).post(`${API}/events/${id}/transition`).set(bearer(token)).send({ action, ...(note ? { note } : {}) });

async function otherOrganizer(t: Tenant) {
  const user = await makeUser({ role: 'organizer', collegeId: t.college._id });
  return { user, token: await tokenFor(user) };
}

describe('creating events', () => {
  it('creates a draft whose tenant, creator and counters come from the server', async () => {
    const res = await create(A.t.organizer);
    expect(res.status).toBe(201);
    const e = res.body.data;
    expect(e.status).toBe('draft');
    expect(e.collegeId).toBe(A.college.id);
    expect(e.createdBy).toBe(A.organizer.id);
    expect(e.organizerIds).toEqual([A.organizer.id]);
    expect(e.confirmedCount).toBe(0);
    expect(e.slug).toMatch(/^workshop-.*-[0-9a-f]{6}$/);
    expect(e.teamSize).toEqual({ min: 1, max: 1 });
    expect(await AuditLog.findOne({ action: 'event.create', entityId: e.id })).toBeTruthy();
  });

  it.each(['collegeId', 'status', 'confirmedCount', 'waitlistCount', 'createdBy', 'approvedBy', 'slug', 'statusHistory'])(
    'rejects client-supplied "%s" (mass assignment)', async (field) => {
      const res = await create(A.t.organizer, eventBody({ [field]: field === 'status' ? 'published' : B.college.id }));
      expect(res.status).toBe(400);
    });

  it('validates dates, capacity, enums and URLs', async () => {
    const now = Date.now();
    const iso = (ms: number) => new Date(now + ms).toISOString();
    const bad: Record<string, unknown>[] = [
      { endAt: iso(9 * DAY) }, // ends before it starts
      { registrationClosesAt: iso(11 * DAY) }, // closes after the event ends
      { registrationOpensAt: iso(6 * DAY) }, // opens after it closes
      { capacity: 0 }, { capacity: 1.5 }, { category: 'quidditch' }, { mode: 'telepathy' },
      { bannerUrl: 'javascript:alert(1)' }, { meetingUrl: 'not a url' }, { title: 'ab' }, { startAt: 'tomorrow-ish' },
      { participationType: 'team' }, // team events need a team size
      { participationType: 'team', teamSize: { min: 4, max: 2 } },
    ];
    for (const o of bad) expect((await create(A.t.organizer, eventBody(o))).status, JSON.stringify(o)).toBe(400);
  });

  it('forces individual events to a 1-person team size and keeps team settings for team events', async () => {
    const solo = await create(A.t.organizer, eventBody({ participationType: 'individual', teamSize: { min: 3, max: 5 } }));
    expect(solo.body.data.teamSize).toEqual({ min: 1, max: 1 });
    const team = await create(A.t.organizer, eventBody({ participationType: 'team', teamSize: { min: 2, max: 4 } }));
    expect(team.body.data.teamSize).toEqual({ min: 2, max: 4 });
  });

  it('is limited to organizers and college admins', async () => {
    expect((await create(A.t.student)).status).toBe(403);
    expect((await create(A.t.judge)).status).toBe(403);
    expect((await create(root.token)).status).toBe(403);
    expect((await request(app).post(`${API}/events`).send(eventBody())).status).toBe(401);
    expect((await create(A.t.admin)).status).toBe(201);
  });

  it('validates related records belong to the same college', async () => {
    expect((await create(A.t.organizer, eventBody({ departmentId: B.dept.id }))).status).toBe(400);
    expect((await create(A.t.organizer, eventBody({ departmentId: A.dept.id }))).status).toBe(201);
    const pending = await makeCollege({ status: 'pending' });
    expect((await create(A.t.organizer, eventBody({ eligibleCollegeIds: [pending.id] }))).status).toBe(400);
    expect((await create(A.t.organizer, eventBody({ eligibleCollegeIds: [B.college.id] }))).status).toBe(201);
    // organizers cannot assign other organizers; admins can, but only from their own college
    expect((await create(A.t.organizer, eventBody({ organizerIds: [A.organizer.id] }))).status).toBe(403);
    expect((await create(A.t.admin, eventBody({ organizerIds: [B.organizer.id] }))).status).toBe(400);
    const ok = await create(A.t.admin, eventBody({ organizerIds: [A.organizer.id] }));
    expect(ok.status).toBe(201);
    expect(ok.body.data.organizerIds).toEqual([A.organizer.id]);
  });
});

describe('listing and ownership', () => {
  it('organizers see only their own / assigned events; admins see the whole college; tenants never mix', async () => {
    const T = await makeTenant();
    const other = await otherOrganizer(T);
    const mine = (await create(T.t.organizer)).body.data;
    const theirs = (await create(other.token)).body.data;
    const assigned = (await create(T.t.admin, eventBody({ organizerIds: [T.organizer.id] }))).body.data;
    await create(B.t.organizer);

    const ids = async (token: string) => (await request(app).get(`${API}/events?limit=100`).set(bearer(token))).body.data.map((e: any) => e.id);
    const org = await ids(T.t.organizer);
    expect(org).toContain(mine.id);
    expect(org).toContain(assigned.id);
    expect(org).not.toContain(theirs.id);
    const adm = await ids(T.t.admin);
    expect(adm).toEqual(expect.arrayContaining([mine.id, theirs.id, assigned.id]));
    for (const e of (await request(app).get(`${API}/events?limit=100`).set(bearer(T.t.admin))).body.data) expect(e.collegeId).toBe(T.college.id);
  });

  it('filters by status, category and title, and paginates', async () => {
    const T = await makeTenant();
    await create(T.t.organizer, eventBody({ title: 'Alpha Hack', category: 'hackathon' }));
    await create(T.t.organizer, eventBody({ title: 'Beta Talk', category: 'webinar', mode: 'online', meetingUrl: 'https://meet.example/x' }));
    await create(T.t.organizer, eventBody({ title: 'Gamma Talk', category: 'webinar', mode: 'online', meetingUrl: 'https://meet.example/y' }));
    const get = (q: string) => request(app).get(`${API}/events?${q}`).set(bearer(T.t.organizer));
    expect((await get('category=webinar')).body.data).toHaveLength(2);
    expect((await get('search=alpha')).body.data).toHaveLength(1);
    expect((await get('status=approved')).body.data).toHaveLength(0);
    const page = await get('limit=2&page=2');
    expect(page.body.data).toHaveLength(1);
    expect(page.body.meta).toMatchObject({ page: 2, limit: 2, total: 3, totalPages: 2 });
    expect((await get('status=bogus')).status).toBe(400);
  });

  it('hides events of other colleges and of other organizers (404, identical to a missing event)', async () => {
    const T = await makeTenant();
    const other = await otherOrganizer(T);
    const ev = (await create(T.t.organizer)).body.data;
    const missing = await request(app).get(`${API}/events/64b000000000000000000000`).set(bearer(T.t.organizer));
    for (const token of [other.token, B.t.admin, B.t.organizer]) {
      const r1 = await request(app).get(`${API}/events/${ev.id}`).set(bearer(token));
      expect(r1.status).toBe(404);
      expect(r1.body.error).toEqual(missing.body.error);
      expect((await request(app).patch(`${API}/events/${ev.id}`).set(bearer(token)).send({ title: 'Hijacked title' })).status).toBe(404);
      expect((await request(app).delete(`${API}/events/${ev.id}`).set(bearer(token))).status).toBe(404);
      expect((await act(token, ev.id, 'submit')).status).toBe(404);
      expect((await request(app).get(`${API}/events/${ev.id}/registrations`).set(bearer(token))).status).toBe(404);
    }
    expect((await request(app).get(`${API}/events/${ev.id}`).set(bearer(T.t.admin))).status).toBe(200);
    expect((await Event.findById(ev.id))!.title).toBe(ev.title);
  });
});

describe('editing rules', () => {
  it('draft and rejected events are fully editable', async () => {
    const ev = (await create(A.t.organizer)).body.data;
    const res = await request(app).patch(`${API}/events/${ev.id}`).set(bearer(A.t.organizer)).send({ title: 'Renamed Workshop', capacity: 50, venue: { address: '12 College Road' }, tags: ['AI', 'ML'], meetingUrl: null });
    expect(res.status).toBe(200);
    expect(res.body.data.title).toBe('Renamed Workshop');
    expect(res.body.data.venue).toMatchObject({ name: 'Seminar Hall A', address: '12 College Road' }); // venue merged, not replaced
    expect(res.body.data.tags).toEqual(['ai', 'ml']);
    expect(res.body.data.slug).toBe(ev.slug); // URLs stay stable
  });

  it('validates the merged schedule and rejects unknown or forbidden fields', async () => {
    const ev = (await create(A.t.organizer)).body.data;
    const patch = (b: object) => request(app).patch(`${API}/events/${ev.id}`).set(bearer(A.t.organizer)).send(b);
    expect((await patch({ endAt: new Date(Date.now() + DAY).toISOString() })).status).toBe(400);
    expect((await patch({ status: 'published' })).status).toBe(400);
    expect((await patch({ collegeId: B.college.id })).status).toBe(400);
    expect((await patch({ confirmedCount: 99 })).status).toBe(400);
    expect((await patch({})).status).toBe(400);
  });

  it('locks editing while pending approval and restricts fields after approval', async () => {
    const ev = (await create(A.t.organizer)).body.data;
    await act(A.t.organizer, ev.id, 'submit');
    const locked = await request(app).patch(`${API}/events/${ev.id}`).set(bearer(A.t.organizer)).send({ description: 'Changing things while it is under review.' });
    expect(locked.status).toBe(409);
    expect(locked.body.error.code).toBe('EVENT_LOCKED');

    await act(A.t.admin, ev.id, 'approve');
    const ok = await request(app).patch(`${API}/events/${ev.id}`).set(bearer(A.t.organizer)).send({ description: 'A better, longer description after approval.', capacity: 80 });
    expect(ok.status).toBe(200);
    const fieldLocked = await request(app).patch(`${API}/events/${ev.id}`).set(bearer(A.t.organizer)).send({ title: 'Sneaky rename', startAt: new Date(Date.now() + 20 * DAY).toISOString() });
    expect(fieldLocked.status).toBe(409);
    expect(fieldLocked.body.error.code).toBe('FIELD_LOCKED');
    expect((await Event.findById(ev.id))!.title).toBe(ev.title);
  });

  it('ongoing and completed events cannot be edited', async () => {
    const e = await makeEvent(A, { status: 'ongoing' });
    const res = await request(app).patch(`${API}/events/${e.id}`).set(bearer(A.t.organizer)).send({ description: 'Late edit to a running event.' });
    expect(res.status).toBe(409);
  });
});

describe('approval lifecycle', () => {
  it('walks the full path: submit → approve → publish → open registration → start → complete', async () => {
    const ev = (await create(A.t.organizer)).body.data;
    const steps: [string, string, string][] = [
      [A.t.organizer, 'submit', 'pending_approval'], [A.t.admin, 'approve', 'approved'], [A.t.organizer, 'publish', 'published'],
      [A.t.organizer, 'open_registration', 'registration_open'], [A.t.organizer, 'start', 'ongoing'], [A.t.organizer, 'complete', 'completed'],
    ];
    for (const [token, action, expected] of steps) {
      const res = await act(token, ev.id, action);
      expect(res.status, action).toBe(200);
      expect(res.body.data.status).toBe(expected);
    }
    const final = await Event.findById(ev.id);
    expect(String(final!.approvedBy)).toBe(A.admin.id);
    expect(final!.approvedAt).toBeTruthy();
    expect(final!.publishedAt).toBeTruthy();
    expect(final!.statusHistory.map((h: any) => h.to)).toEqual(['draft', 'pending_approval', 'approved', 'published', 'registration_open', 'ongoing', 'completed']);
    expect(await AuditLog.countDocuments({ entityId: ev.id, action: /^event\./ })).toBeGreaterThanOrEqual(6);
  });

  it('only a college admin of the same college can approve or reject', async () => {
    const ev = (await create(A.t.organizer)).body.data;
    await act(A.t.organizer, ev.id, 'submit');
    expect((await act(A.t.organizer, ev.id, 'approve')).status).toBe(403);
    expect((await act(A.t.organizer, ev.id, 'reject', 'no')).status).toBe(403);
    expect((await act(B.t.admin, ev.id, 'approve')).status).toBe(404);
    expect((await act(root.token, ev.id, 'approve')).status).toBe(403);
    expect(await AuditLog.findOne({ action: 'event.approve', outcome: 'denied', actorId: A.organizer._id })).toBeTruthy();
    expect((await act(A.t.admin, ev.id, 'approve')).status).toBe(200);
  });

  it('rejection needs a reason, is visible to the organizer, and the event can be fixed and resubmitted', async () => {
    const ev = (await create(A.t.organizer)).body.data;
    await act(A.t.organizer, ev.id, 'submit');
    expect((await act(A.t.admin, ev.id, 'reject')).status).toBe(400);
    const rej = await act(A.t.admin, ev.id, 'reject', 'Please add a venue map and clearer rules.');
    expect(rej.body.data.status).toBe('rejected');
    expect(rej.body.data.rejectionReason).toContain('venue map');
    expect(await Notification.findOne({ userId: A.organizer._id, type: 'event_approval', title: /needs changes/ })).toBeTruthy();

    expect((await request(app).patch(`${API}/events/${ev.id}`).set(bearer(A.t.organizer)).send({ description: 'Now with a venue map and clearer rules for all.' })).status).toBe(200);
    expect((await act(A.t.organizer, ev.id, 'submit')).body.data.status).toBe('pending_approval');
    const ok = await act(A.t.admin, ev.id, 'approve');
    expect(ok.body.data.rejectionReason).toBeUndefined();
  });

  it('allows withdrawing a submission', async () => {
    const ev = (await create(A.t.organizer)).body.data;
    await act(A.t.organizer, ev.id, 'submit');
    expect((await act(A.t.organizer, ev.id, 'withdraw')).body.data.status).toBe('draft');
  });

  it('rejects every out-of-order transition with 409 INVALID_TRANSITION', async () => {
    const ev = (await create(A.t.organizer)).body.data;
    for (const action of ['approve', 'reject', 'publish', 'open_registration', 'start', 'complete', 'withdraw']) {
      const res = await act(A.t.admin, ev.id, action, 'note');
      expect(res.status, action).toBe(409);
      expect(res.body.error.code).toBe('INVALID_TRANSITION');
    }
    await act(A.t.organizer, ev.id, 'submit');
    expect((await act(A.t.organizer, ev.id, 'submit')).status).toBe(409);
    expect((await request(app).post(`${API}/events/${ev.id}/transition`).set(bearer(A.t.organizer)).send({ action: 'teleport' })).status).toBe(400);
    expect((await Event.findById(ev.id))!.status).toBe('pending_approval');
  });

  it('two simultaneous approvals: exactly one wins', async () => {
    const ev = (await create(A.t.organizer)).body.data;
    await act(A.t.organizer, ev.id, 'submit');
    const [x, y] = await Promise.all([act(A.t.admin, ev.id, 'approve'), act(A.t.admin, ev.id, 'approve')]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    expect((await Event.findById(ev.id))!.statusHistory.filter((h: any) => h.to === 'approved')).toHaveLength(1);
  });

  it('refuses to submit incomplete events and lists what is missing', async () => {
    const noVenue = (await create(A.t.organizer, { ...eventBody(), venue: undefined })).body.data;
    const r1 = await act(A.t.organizer, noVenue.id, 'submit');
    expect(r1.status).toBe(400);
    expect(r1.body.error.details.map((d: any) => d.path)).toContain('venue.name');

    const online = (await create(A.t.organizer, eventBody({ mode: 'online', venue: undefined, description: 'short' }))).body.data;
    const paths = (await act(A.t.organizer, online.id, 'submit')).body.error.details.map((d: any) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['meetingUrl', 'description']));

    const stale = await makeEvent(A, { status: 'draft', endAt: new Date(Date.now() - DAY), startAt: new Date(Date.now() - 2 * DAY), registrationClosesAt: new Date(Date.now() - 3 * DAY), registrationOpensAt: new Date(Date.now() - 4 * DAY) });
    expect((await act(A.t.organizer, stale.id, 'submit')).status).toBe(400);
  });

  it('cannot publish once the registration deadline has passed', async () => {
    const e = await makeEvent(A, { status: 'approved', registrationOpensAt: new Date(Date.now() - 2 * DAY), registrationClosesAt: new Date(Date.now() - HOUR_MS) });
    expect((await act(A.t.organizer, e.id, 'publish')).status).toBe(400);
  });
});
const HOUR_MS = 3_600_000;

describe('deleting events', () => {
  it('deletes drafts and rejected events only, with an audit record', async () => {
    const ev = (await create(A.t.organizer)).body.data;
    expect((await request(app).delete(`${API}/events/${ev.id}`).set(bearer(A.t.organizer))).status).toBe(200);
    expect(await Event.findById(ev.id)).toBeNull();
    expect(await AuditLog.findOne({ action: 'event.delete', entityId: ev.id })).toBeTruthy();

    for (const status of ['pending_approval', 'approved', 'published', 'registration_open', 'ongoing', 'completed', 'cancelled']) {
      const e = await makeEvent(A, { status });
      const res = await request(app).delete(`${API}/events/${e.id}`).set(bearer(A.t.organizer));
      expect(res.status, status).toBe(409);
      expect(await Event.findById(e.id)).toBeTruthy();
    }
    const rejected = await makeEvent(A, { status: 'rejected' });
    expect((await request(app).delete(`${API}/events/${rejected.id}`).set(bearer(A.t.organizer))).status).toBe(200);
  });
});

describe('cancelling events', () => {
  it('cancels registrations and teams, resets counters and notifies participants', async () => {
    const T = await makeTenant();
    const ev = await makeEvent(T, { capacity: 2, participationType: 'team', teamSize: { min: 1, max: 3 } });
    const [s1, s2, s3] = await Promise.all([makeStudent(T.college._id), makeStudent(T.college._id), makeStudent(T.college._id)]);
    for (const [i, s] of [s1, s2, s3].entries()) {
      const r = await request(app).post(`${API}/teams`).set(bearer(s.token)).send({ eventId: ev.id, name: `Team ${i}` });
      expect(r.status).toBe(201);
    }
    expect(await Registration.countDocuments({ eventId: ev._id, status: 'confirmed' })).toBe(2);
    expect(await Registration.countDocuments({ eventId: ev._id, status: 'waitlisted' })).toBe(1);

    const res = await act(T.t.organizer, ev.id, 'cancel', 'Venue unavailable');
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('cancelled');
    const after = await Event.findById(ev.id);
    expect([after!.confirmedCount, after!.waitlistCount]).toEqual([0, 0]);
    expect(await Registration.countDocuments({ eventId: ev._id, status: { $in: ['confirmed', 'waitlisted'] } })).toBe(0);
    expect(await Team.countDocuments({ eventId: ev._id, status: { $ne: 'disbanded' } })).toBe(0);
    expect(await Notification.countDocuments({ userId: { $in: [s1.user._id, s2.user._id, s3.user._id] }, title: /was cancelled/ })).toBe(3);
    // cancelled events leave the public catalogue and cannot be registered for
    expect((await request(app).get(`${API}/catalog/events/${ev.slug}`)).status).toBe(404);
    expect((await registerFor(s1.token, ev.id)).status).toBe(404);
    expect((await act(T.t.organizer, ev.id, 'publish')).status).toBe(409);
  });

  it('can cancel from any pre-completion status but not from completed or cancelled', async () => {
    for (const status of ['draft', 'pending_approval', 'approved', 'published', 'registration_open', 'ongoing']) {
      const e = await makeEvent(A, { status });
      expect((await act(A.t.admin, e.id, 'cancel')).status, status).toBe(200);
    }
    for (const status of ['completed', 'cancelled']) {
      expect((await act(A.t.admin, (await makeEvent(A, { status })).id, 'cancel')).status, status).toBe(409);
    }
  });
});

describe('organizer / admin overview statistics', () => {
  it('reports real per-organizer numbers and the admin events summary', async () => {
    const T = await makeTenant();
    await create(T.t.organizer);
    const open = await makeEvent(T, { capacity: 1 });
    const [s1, s2] = await Promise.all([makeStudent(T.college._id), makeStudent(T.college._id)]);
    await registerFor(s1.token, open.id);
    await registerFor(s2.token, open.id);
    const org = await request(app).get(`${API}/stats/overview`).set(bearer(T.t.organizer));
    expect(org.body.data.scope).toBe('organizer');
    expect(org.body.data.events.total).toBe(2);
    expect(org.body.data.events.byStatus).toMatchObject({ draft: 1, registration_open: 1 });
    expect(org.body.data.registrations).toMatchObject({ confirmed: 1, waitlisted: 1 });
    expect(org.body.data.upcoming.map((e: any) => e.id)).toContain(open.id);
    const adm = await request(app).get(`${API}/stats/overview`).set(bearer(T.t.admin));
    expect(adm.body.data.events.total).toBe(2);
    const other = await request(app).get(`${API}/stats/overview`).set(bearer(B.t.organizer));
    expect(other.body.data.events.total).not.toBe(2); // another tenant's numbers are unaffected
    expect(uid()).toBeTruthy();
  });
});
