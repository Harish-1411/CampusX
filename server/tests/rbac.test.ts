import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { AuditLog, User } from '../src/models';
import { outbox } from '../src/utils/mailer';
import { API, PASSWORD, app, bearer, loginRaw, makeSuperAdmin, makeTenant, makeUser, tokenFor, uid } from './helpers';

type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let A: Tenant;
let root: Awaited<ReturnType<typeof makeSuperAdmin>>;

beforeAll(async () => {
  A = await makeTenant();
  root = await makeSuperAdmin();
});

describe('authentication is required everywhere', () => {
  it.each([
    ['get', '/users'], ['post', '/users'], ['get', '/departments'], ['post', '/departments'],
    ['get', '/colleges'], ['get', '/audit-logs'], ['get', '/stats/overview'], ['get', '/auth/me'],
  ])('%s %s -> 401 without a token', async (method, path) => {
    const res = await (request(app) as any)[method](`${API}${path}`).send({});
    expect(res.status).toBe(401);
  });
});

describe('role permission matrix (enforced on the server)', () => {
  const forbidden: Array<[string, 'student' | 'organizer' | 'judge', string, string]> = [];
  for (const role of ['student', 'organizer', 'judge'] as const) {
    forbidden.push(['list users', role, 'get', '/users'], ['create user', role, 'post', '/users'], ['create department', role, 'post', '/departments'],
      ['read audit logs', role, 'get', '/audit-logs'], ['list all colleges', role, 'get', '/colleges']);
    if (role !== 'organizer') forbidden.push(['overview stats', role, 'get', '/stats/overview']); // organizers have their own scope since Slice 2
  }
  it.each(forbidden)('%s is forbidden for %s', async (_label, role, method, path) => {
    const res = await (request(app) as any)[method](`${API}${path}`).set(bearer(A.t[role])).send({});
    expect(res.status).toBe(403);
  });

  it('college admin cannot use platform-level college administration', async () => {
    expect((await request(app).get(`${API}/colleges`).set(bearer(A.t.admin))).status).toBe(403);
    expect((await request(app).post(`${API}/colleges/${A.college.id}/suspend`).set(bearer(A.t.admin)).send({ reason: 'self harm' })).status).toBe(403);
    expect((await request(app).post(`${API}/colleges/${A.college.id}/approve`).set(bearer(A.t.admin)).send({})).status).toBe(403);
  });

  it('super admin does not manage a single college\'s departments or hold tenant-bound capabilities', async () => {
    const res = await request(app).post(`${API}/departments`).set(bearer(root.token)).send({ name: 'Nope', code: 'NOPE' });
    expect(res.status).toBe(403);
  });

  it('every role can read its own college departments, super admin can read all', async () => {
    for (const role of ['admin', 'organizer', 'judge', 'student'] as const) {
      const res = await request(app).get(`${API}/departments`).set(bearer(A.t[role]));
      expect(res.status).toBe(200);
      expect(res.body.data.map((d: any) => d.id)).toContain(A.dept.id);
    }
    expect((await request(app).get(`${API}/departments`).set(bearer(root.token))).status).toBe(200);
  });

  it('records denied attempts in the audit trail', async () => {
    await request(app).get(`${API}/users`).set(bearer(A.t.student));
    const entry = await AuditLog.findOne({ action: 'authz.denied', actorId: A.student._id });
    expect(entry).toBeTruthy();
    expect(entry!.outcome).toBe('denied');
    expect((entry!.metadata as any).path).toBe('/api/v1/users');
  });
});

describe('organizer stats scope', () => {
  it('organizers get an organizer-scoped overview, never platform or college totals', async () => {
    const res = await request(app).get(`${API}/stats/overview`).set(bearer(A.t.organizer));
    expect(res.status).toBe(200);
    expect(res.body.data.scope).toBe('organizer');
    expect(res.body.data.users).toBeUndefined();
  });
});

describe('privilege escalation protection', () => {
  it('college admin cannot create super admins or other college admins', async () => {
    for (const role of ['super_admin', 'college_admin']) {
      const res = await request(app).post(`${API}/users`).set(bearer(A.t.admin)).send({ name: 'Evil Admin', email: `evil.${uid()}@test.example`, role, password: PASSWORD });
      expect(res.status).toBe(403);
    }
  });

  it('college admin can create organizers, judges and students in their own college only', async () => {
    const res = await request(app).post(`${API}/users`).set(bearer(A.t.admin)).send({ name: 'New Organizer', email: `org.${uid()}@test.example`, role: 'organizer', password: PASSWORD });
    expect(res.status).toBe(201);
    expect(res.body.data.collegeId).toBe(A.college.id);
  });

  it('college admin cannot choose the college of a new user', async () => {
    const other = await makeTenant();
    const res = await request(app).post(`${API}/users`).set(bearer(A.t.admin)).send({ name: 'Smuggled', email: `s.${uid()}@test.example`, role: 'student', password: PASSWORD, collegeId: other.college.id });
    expect(res.status).toBe(400);
    expect(await User.countDocuments({ collegeId: other.college._id, name: 'Smuggled' })).toBe(0);
  });

  it('super admin must name a college for non-super users, and may create other roles', async () => {
    const missing = await request(app).post(`${API}/users`).set(bearer(root.token)).send({ name: 'No College', email: `n.${uid()}@test.example`, role: 'organizer', password: PASSWORD });
    expect(missing.status).toBe(400);
    const ok = await request(app).post(`${API}/users`).set(bearer(root.token)).send({ name: 'Chosen', email: `c.${uid()}@test.example`, role: 'college_admin', password: PASSWORD, collegeId: A.college.id });
    expect(ok.status).toBe(201);
  });

  it('college admin cannot promote anyone to college admin or touch other admins', async () => {
    const target = await makeUser({ role: 'student', collegeId: A.college._id });
    const promote = await request(app).patch(`${API}/users/${target.id}/role`).set(bearer(A.t.admin)).send({ role: 'college_admin' });
    expect(promote.status).toBe(403);
    const peer = await makeUser({ role: 'college_admin', collegeId: A.college._id });
    expect((await request(app).patch(`${API}/users/${peer.id}/role`).set(bearer(A.t.admin)).send({ role: 'student' })).status).toBe(403);
    expect((await request(app).post(`${API}/users/${peer.id}/suspend`).set(bearer(A.t.admin)).send({})).status).toBe(403);
  });

  it('nobody can change their own role or suspend themselves', async () => {
    expect((await request(app).patch(`${API}/users/${A.admin.id}/role`).set(bearer(A.t.admin)).send({ role: 'student' })).status).toBe(400);
    expect((await request(app).post(`${API}/users/${A.admin.id}/suspend`).set(bearer(A.t.admin)).send({})).status).toBe(400);
  });

  it('super admin roles cannot be changed through the role endpoint', async () => {
    const other = await makeSuperAdmin();
    expect((await request(app).patch(`${API}/users/${other.user.id}/role`).set(bearer(root.token)).send({ role: 'student' })).status).toBe(400);
    const student = await makeUser({ role: 'student', collegeId: A.college._id });
    expect((await request(app).patch(`${API}/users/${student.id}/role`).set(bearer(root.token)).send({ role: 'super_admin' })).status).toBe(400);
  });

  it.each([
    ['role', { role: 'super_admin' }], ['collegeId', { collegeId: '64b000000000000000000000' }], ['points', { points: 1_000_000 }],
    ['status', { status: 'active' }], ['email', { email: 'new@test.example' }], ['isBootstrapAdmin', { isBootstrapAdmin: true }],
  ])('profile update rejects "%s" (mass assignment)', async (_n, extra) => {
    const res = await request(app).patch(`${API}/users/me`).set(bearer(A.t.student)).send({ name: 'Renamed', ...extra });
    expect(res.status).toBe(400);
  });

  it('students can update their own profile within safe limits', async () => {
    const res = await request(app).patch(`${API}/users/me`).set(bearer(A.t.student)).send({ bio: 'Builder', skills: ['React', 'Node'], githubUrl: 'https://github.com/campusx', profileVisibility: 'public' });
    expect(res.status).toBe(200);
    expect(res.body.data.skills).toEqual(['React', 'Node']);
    expect(res.body.data.role).toBe('student');
    expect((await request(app).patch(`${API}/users/me`).set(bearer(A.t.student)).send({ githubUrl: 'https://evil.example/x' })).status).toBe(400);
    expect((await request(app).patch(`${API}/users/me`).set(bearer(A.t.student)).send({ githubUrl: 'javascript:alert(1)' })).status).toBe(400);
  });
});

describe('immediate effect of account changes', () => {
  it('suspending a user kills their existing access token at once', async () => {
    const victim = await makeUser({ role: 'student', collegeId: A.college._id });
    const token = await tokenFor(victim);
    expect((await request(app).get(`${API}/auth/me`).set(bearer(token))).status).toBe(200);
    expect((await request(app).post(`${API}/users/${victim.id}/suspend`).set(bearer(A.t.admin)).send({ reason: 'policy' })).status).toBe(200);
    expect((await request(app).get(`${API}/auth/me`).set(bearer(token))).status).toBe(401);
    expect((await loginRaw(victim.email)).status).toBe(403);
    expect((await request(app).post(`${API}/users/${victim.id}/reactivate`).set(bearer(A.t.admin))).status).toBe(200);
    expect((await loginRaw(victim.email)).status).toBe(200);
  });

  it('changing a role forces re-authentication and the new permissions apply', async () => {
    const user = await makeUser({ role: 'student', collegeId: A.college._id });
    const token = await tokenFor(user);
    expect((await request(app).patch(`${API}/users/${user.id}/role`).set(bearer(A.t.admin)).send({ role: 'judge' })).status).toBe(200);
    expect((await request(app).get(`${API}/auth/me`).set(bearer(token))).status).toBe(401);
    const fresh = await loginRaw(user.email);
    expect(fresh.body.data.user.role).toBe('judge');
  });

  it('invitation flow: user created without a password receives an e-mail and sets their own', async () => {
    const email = `invited.${uid()}@test.example`;
    const res = await request(app).post(`${API}/users`).set(bearer(A.t.admin)).send({ name: 'Invited Judge', email, role: 'judge' });
    expect(res.status).toBe(201);
    expect((await loginRaw(email)).status).toBe(401); // no usable password yet
    const mail = [...outbox].reverse().find((m) => m.to === email)!;
    const token = /token=([\w-]+)/.exec(mail.text)![1]!;
    expect((await request(app).post(`${API}/auth/reset-password`).send({ token, newPassword: 'MyOwnPassw0rd!' })).status).toBe(200);
    expect((await loginRaw(email, 'MyOwnPassw0rd!')).status).toBe(200);
  });
});
