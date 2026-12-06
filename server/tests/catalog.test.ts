import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { API, DAY, HOUR, app, bearer, makeCollege, makeEvent, makeStudent, makeTenant, registerFor, type Tenant } from './helpers';

let A: Tenant;
let B: Tenant;
const get = (q: string, token?: string) => {
  const r = request(app).get(`${API}/catalog/events${q}`);
  return token ? r.set(bearer(token)) : r;
};
const idsOf = (res: request.Response) => res.body.data.map((e: any) => e.id);

beforeAll(async () => {
  A = await makeTenant();
  B = await makeTenant();
});

describe('catalogue visibility', () => {
  it('shows published, open, ongoing and completed events only — never drafts, pending, approved, rejected or cancelled', async () => {
    const hidden = [];
    for (const status of ['draft', 'pending_approval', 'approved', 'rejected', 'cancelled']) hidden.push(await makeEvent(A, { status }));
    const shown = [];
    for (const status of ['published', 'registration_open', 'ongoing']) shown.push(await makeEvent(A, { status }));
    const ids = idsOf(await get('?limit=100'));
    for (const e of shown) expect(ids).toContain(e.id);
    for (const e of hidden) {
      expect(ids).not.toContain(e.id);
      expect((await request(app).get(`${API}/catalog/events/${e.slug}`)).status).toBe(404);
    }
  });

  it('keeps private events inside the organising college', async () => {
    const priv = await makeEvent(A, { visibility: 'private' });
    const insider = await makeStudent(A.college._id);
    const outsider = await makeStudent(B.college._id);
    expect(idsOf(await get('?limit=100'))).not.toContain(priv.id);
    expect(idsOf(await get('?limit=100', outsider.token))).not.toContain(priv.id);
    expect(idsOf(await get('?limit=100', insider.token))).toContain(priv.id);
    expect(idsOf(await get('?limit=100', A.t.organizer))).toContain(priv.id);
    for (const token of [undefined, outsider.token]) {
      const r = token ? await request(app).get(`${API}/catalog/events/${priv.slug}`).set(bearer(token)) : await request(app).get(`${API}/catalog/events/${priv.slug}`);
      expect(r.status).toBe(404);
    }
    expect((await request(app).get(`${API}/catalog/events/${priv.slug}`).set(bearer(insider.token))).status).toBe(200);
    expect((await registerFor(outsider.token, priv.id)).status).toBe(404);
  });

  it('treats an invalid or expired token as anonymous instead of failing', async () => {
    const res = await get('?limit=1', 'not-a-real-token');
    expect(res.status).toBe(200);
  });

  it('exposes no internal fields', async () => {
    await makeEvent(A, { meetingUrl: 'https://meet.example/secret-room' });
    const res = await get('?limit=100');
    const json = JSON.stringify(res.body);
    for (const leak of ['organizerIds', 'createdBy', 'approvedBy', 'statusHistory', 'rejectionReason', 'secret-room', 'eligibleCollegeIds']) expect(json).not.toContain(leak);
    const first = res.body.data[0];
    expect(first.college).toMatchObject({ name: expect.any(String), code: expect.any(String) });
  });
});

describe('search, filters, sorting and pagination', () => {
  let T: Tenant;
  let hack: any, talk: any, past: any, online: any, team: any;
  beforeAll(async () => {
    T = await makeTenant();
    const now = Date.now();
    hack = await makeEvent(T, { title: 'Quantum Hackathon', category: 'hackathon', tags: ['quantum', 'coding'], participationType: 'team', teamSize: { min: 2, max: 4 }, startAt: new Date(now + 3 * DAY), endAt: new Date(now + 4 * DAY), registrationClosesAt: new Date(now + 2 * DAY) });
    talk = await makeEvent(T, { title: 'Robotics Seminar', category: 'webinar', mode: 'online', meetingUrl: 'https://meet.example/r', description: 'Learn about swarm robotics in the field', startAt: new Date(now + 6 * DAY), endAt: new Date(now + 6 * DAY + HOUR), registrationClosesAt: new Date(now + 5 * DAY) });
    past = await makeEvent(T, { title: 'Old Symposium', category: 'symposium', status: 'completed', registrationOpensAt: new Date(now - 20 * DAY), registrationClosesAt: new Date(now - 11 * DAY), startAt: new Date(now - 10 * DAY), endAt: new Date(now - 9 * DAY) });
    online = await makeEvent(T, { title: 'Cyber Defence Cup', category: 'cybersecurity', mode: 'hybrid', meetingUrl: 'https://meet.example/c', startAt: new Date(now + 9 * DAY), endAt: new Date(now + 9 * DAY + HOUR), registrationClosesAt: new Date(now + 8 * DAY) });
    team = await makeEvent(T, { title: 'Closed Soon Draft Jam', category: 'coding', status: 'published' });
  });
  const mine = (q: string, token?: string) => get(`?collegeId=${T.college.id}&${q}`, token);

  it('searches titles, tags and descriptions, case-insensitively and literally', async () => {
    expect(idsOf(await mine('q=quantum'))).toEqual([hack.id]);
    expect(idsOf(await mine('q=SWARM'))).toEqual([talk.id]);
    expect(idsOf(await mine('q=hackath'))).toEqual([hack.id]); // partial words work
    expect(idsOf(await mine('q=' + encodeURIComponent('.*')))).toEqual([]); // regex characters are not interpreted
  });

  it('filters by category (single and comma-separated), mode, participation type and college', async () => {
    expect(idsOf(await mine('category=hackathon'))).toEqual([hack.id]);
    expect((idsOf(await mine('category=hackathon,webinar'))).sort()).toEqual([hack.id, talk.id].sort());
    expect(idsOf(await mine('mode=online'))).toEqual([talk.id]);
    expect(idsOf(await mine('participation=team'))).toEqual([hack.id]);
    expect(idsOf(await get(`?collegeId=${B.college.id}&limit=100`))).not.toContain(hack.id);
  });

  it('handles the time window: current by default, past on request, and date ranges', async () => {
    expect(idsOf(await mine('limit=100'))).not.toContain(past.id);
    expect(idsOf(await mine('when=past'))).toEqual([past.id]);
    expect(idsOf(await mine('when=all&limit=100'))).toContain(past.id);
    expect(idsOf(await mine('when=ongoing'))).toEqual([]);
    const from = new Date(Date.now() + 5 * DAY).toISOString();
    const to = new Date(Date.now() + 7 * DAY).toISOString();
    expect(idsOf(await mine(`from=${from}&to=${to}`))).toEqual([talk.id]);
  });

  it('filters to events that are open for registration right now', async () => {
    const ids = idsOf(await mine('registrationOpen=true&limit=100'));
    expect(ids).toContain(hack.id);
    expect(ids).not.toContain(team.id); // published but registration not opened
  });

  it('sorts by start date, closing soon and newest, with stable pagination', async () => {
    const soonest = idsOf(await mine('sort=soonest&limit=100'));
    expect(soonest.indexOf(hack.id)).toBeLessThan(soonest.indexOf(talk.id));
    expect(soonest.indexOf(talk.id)).toBeLessThan(soonest.indexOf(online.id));
    const latest = idsOf(await mine('sort=latest&limit=100'));
    expect(latest.indexOf(online.id)).toBeLessThan(latest.indexOf(hack.id));
    const closing = idsOf(await mine('sort=closing&limit=100'));
    expect(closing.indexOf(hack.id)).toBeLessThan(closing.indexOf(online.id));

    const p1 = await mine('limit=2&page=1');
    const p2 = await mine('limit=2&page=2');
    expect(p1.body.meta).toMatchObject({ page: 1, limit: 2, total: 4, totalPages: 2 });
    expect(new Set([...idsOf(p1), ...idsOf(p2)]).size).toBe(4); // no duplicates or gaps across pages
  });

  it('rejects malformed or hostile filters', async () => {
    for (const q of ['category=quidditch', 'mode=teleport', 'when=never', 'limit=500', 'page=0', 'collegeId=abc', 'category[$ne]=x', 'q[$gt]=', 'from=notadate', 'sort=random']) {
      expect((await get(`?${q}`)).status, q).toBe(400);
    }
  });
});

describe('event details', () => {
  it('can be fetched by slug or id and reports seats left', async () => {
    const e = await makeEvent(A, { capacity: 3, confirmedCount: 3, waitlistCount: 2 });
    const bySlug = await request(app).get(`${API}/catalog/events/${e.slug}`);
    const byId = await request(app).get(`${API}/catalog/events/${e.id}`);
    expect(bySlug.status).toBe(200);
    expect(byId.body.data.id).toBe(bySlug.body.data.id);
    expect(bySlug.body.data).toMatchObject({ capacity: 3, spotsLeft: 0, isFull: true, waitlistCount: 2, description: expect.any(String) });
    expect((await request(app).get(`${API}/catalog/events/does-not-exist`)).status).toBe(404);
  });

  it('shares the meeting link only with confirmed registrants and organizers', async () => {
    const e = await makeEvent(A, { mode: 'online', venue: undefined, meetingUrl: 'https://meet.example/private-room', capacity: 1 });
    const first = await makeStudent(A.college._id);
    const second = await makeStudent(A.college._id);
    const stranger = await makeStudent(A.college._id);
    await registerFor(first.token, e.id);
    await registerFor(second.token, e.id); // waitlisted
    const link = async (token?: string) => (await request(app).get(`${API}/catalog/events/${e.slug}`).set(token ? bearer(token) : {})).body.data.meetingUrl;
    expect(await link()).toBeNull();
    expect(await link(stranger.token)).toBeNull();
    expect(await link(second.token)).toBeNull(); // waitlisted is not enough
    expect(await link(first.token)).toBe('https://meet.example/private-room');
    expect(await link(A.t.organizer)).toBe('https://meet.example/private-room');
    expect(await link(B.t.organizer)).toBeNull(); // another college's organizer
  });

  it('tells each viewer what they can do', async () => {
    const e = await makeEvent(A, { capacity: 1 });
    const own = await makeStudent(A.college._id);
    const foreign = await makeStudent(B.college._id);
    const anon = (await request(app).get(`${API}/catalog/events/${e.slug}`)).body.data.viewer;
    expect(anon.eligibility).toMatchObject({ ok: false, code: 'LOGIN_REQUIRED' });
    const v = async (s: { token: string }) => (await request(app).get(`${API}/catalog/events/${e.slug}`).set(bearer(s.token))).body.data.viewer;
    expect((await v(own)).eligibility.ok).toBe(true);
    expect((await v(foreign)).eligibility).toMatchObject({ ok: false, code: 'NOT_ELIGIBLE' });
    expect((await request(app).get(`${API}/catalog/events/${e.slug}`).set(bearer(A.t.organizer))).body.data.viewer).toMatchObject({ canManage: true, eligibility: { code: 'NOT_A_STUDENT' } });
    expect((await request(app).get(`${API}/catalog/events/${e.slug}`).set(bearer(B.t.organizer))).body.data.viewer.canManage).toBe(false);

    await registerFor(own.token, e.id);
    const after = await v(own);
    expect(after.registration).toMatchObject({ status: 'confirmed', waitlistPosition: null });
    const late = await makeStudent(A.college._id);
    await registerFor(late.token, e.id);
    expect((await v(late)).registration).toMatchObject({ status: 'waitlisted', waitlistPosition: 1 });
  });

  it('covers an independent student and a college that is not in a restricted list', async () => {
    const listed = await makeCollege();
    const e = await makeEvent(A, { allowExternalColleges: true, eligibleCollegeIds: [listed._id] });
    const inList = await makeStudent(listed._id);
    const notInList = await makeStudent(B.college._id);
    const independent = await makeStudent();
    const elig = async (s: { token: string }) => (await request(app).get(`${API}/catalog/events/${e.slug}`).set(bearer(s.token))).body.data.viewer.eligibility;
    expect((await elig(inList)).ok).toBe(true);
    expect((await elig(notInList)).ok).toBe(false); // an explicit list overrides allowExternalColleges
    expect((await elig(independent)).ok).toBe(false);
  });
});
