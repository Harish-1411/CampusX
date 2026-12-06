import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { Department } from '../src/models';
import { API, app, bearer, makeTenant, makeUser, uid } from './helpers';

let T: Awaited<ReturnType<typeof makeTenant>>;
beforeAll(async () => {
  T = await makeTenant();
});

describe('departments CRUD', () => {
  it('creates, reads, updates and archives a department', async () => {
    const created = await request(app).post(`${API}/departments`).set(bearer(T.t.admin)).send({ name: 'Civil Engineering', code: 'civ', description: 'Structures' });
    expect(created.status).toBe(201);
    expect(created.body.data.code).toBe('CIV'); // normalised
    const id = created.body.data.id;

    expect((await request(app).get(`${API}/departments/${id}`).set(bearer(T.t.student))).status).toBe(200);
    const upd = await request(app).patch(`${API}/departments/${id}`).set(bearer(T.t.admin)).send({ description: 'Updated', hodUserId: T.organizer.id });
    expect(upd.status).toBe(200);
    expect(upd.body.data.description).toBe('Updated');

    const arch = await request(app).delete(`${API}/departments/${id}`).set(bearer(T.t.admin));
    expect(arch.body.data.isActive).toBe(false);
    expect(await Department.findById(id)).toBeTruthy(); // archived, never hard-deleted
    const active = await request(app).get(`${API}/departments?isActive=true&limit=100`).set(bearer(T.t.admin));
    expect(active.body.data.map((d: any) => d.id)).not.toContain(id);
  });

  it('validates input, and supports search and pagination', async () => {
    expect((await request(app).post(`${API}/departments`).set(bearer(T.t.admin)).send({ name: 'X', code: '!!' })).status).toBe(400);
    expect((await request(app).post(`${API}/departments`).set(bearer(T.t.admin)).send({ name: 'Extra', code: 'EXT', unknown: 1 })).status).toBe(400);
    expect((await request(app).get(`${API}/departments/not-an-id`).set(bearer(T.t.admin))).status).toBe(400);
    for (const n of ['Alpha', 'Beta', 'Gamma']) await request(app).post(`${API}/departments`).set(bearer(T.t.admin)).send({ name: `${n} Studies`, code: n.slice(0, 4).toUpperCase() });
    const page = await request(app).get(`${API}/departments?limit=2&page=2`).set(bearer(T.t.admin));
    expect(page.body.meta.page).toBe(2);
    expect(page.body.data.length).toBeLessThanOrEqual(2);
    const search = await request(app).get(`${API}/departments?search=gamma`).set(bearer(T.t.admin));
    expect(search.body.data).toHaveLength(1);
    expect((await request(app).get(`${API}/departments?limit=1000`).set(bearer(T.t.admin))).status).toBe(400);
  });

  it('treats regex metacharacters in search as literal text', async () => {
    const res = await request(app).get(`${API}/departments?search=${encodeURIComponent('.*')}`).set(bearer(T.t.admin));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
  });
});

describe('users management', () => {
  it('lists with filters and search', async () => {
    const byRole = await request(app).get(`${API}/users?role=student`).set(bearer(T.t.admin));
    expect(byRole.status).toBe(200);
    for (const u of byRole.body.data) expect(u.role).toBe('student');
    const search = await request(app).get(`${API}/users?search=${encodeURIComponent(T.judge.email)}`).set(bearer(T.t.admin));
    expect(search.body.data).toHaveLength(1);
    expect((await request(app).get(`${API}/users?role=hacker`).set(bearer(T.t.admin))).status).toBe(400);
  });

  it('admin can update safe fields of a user but not e-mail or role via PATCH', async () => {
    const u = await makeUser({ role: 'student', collegeId: T.college._id });
    const ok = await request(app).patch(`${API}/users/${u.id}`).set(bearer(T.t.admin)).send({ name: 'Renamed Student', yearOfStudy: 3, departmentId: T.dept.id });
    expect(ok.status).toBe(200);
    expect(ok.body.data.yearOfStudy).toBe(3);
    expect((await request(app).patch(`${API}/users/${u.id}`).set(bearer(T.t.admin)).send({ email: 'x@y.example' })).status).toBe(400);
    expect((await request(app).patch(`${API}/users/${u.id}`).set(bearer(T.t.admin)).send({ role: 'judge' })).status).toBe(400);
  });

  it('rejects duplicate e-mails and bad payloads when creating users', async () => {
    const email = `dup.${uid()}@test.example`;
    const body = { name: 'Dup User', email, role: 'student', password: 'Str0ngPassw0rd!' };
    expect((await request(app).post(`${API}/users`).set(bearer(T.t.admin)).send(body)).status).toBe(201);
    expect((await request(app).post(`${API}/users`).set(bearer(T.t.admin)).send(body)).status).toBe(409);
    expect((await request(app).post(`${API}/users`).set(bearer(T.t.admin)).send({ ...body, email: 'bad', role: 'wizard' })).status).toBe(400);
  });

  it('suspend / reactivate follow valid transitions', async () => {
    const u = await makeUser({ role: 'student', collegeId: T.college._id });
    expect((await request(app).post(`${API}/users/${u.id}/reactivate`).set(bearer(T.t.admin))).status).toBe(409);
    expect((await request(app).post(`${API}/users/${u.id}/suspend`).set(bearer(T.t.admin)).send({})).status).toBe(200);
    expect((await request(app).post(`${API}/users/${u.id}/suspend`).set(bearer(T.t.admin)).send({})).status).toBe(409);
  });
});
