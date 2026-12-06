import mongoose from 'mongoose';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { AuditLog, Department, User } from '../src/models';
import { scopeFilter } from '../src/utils/tenant';
import { API, PASSWORD, app, bearer, makeSuperAdmin, makeTenant, makeUser, uid } from './helpers';

type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let A: Tenant;
let B: Tenant;
let root: Awaited<ReturnType<typeof makeSuperAdmin>>;

beforeAll(async () => {
  A = await makeTenant();
  B = await makeTenant();
  root = await makeSuperAdmin();
});

describe('cross-college isolation — departments', () => {
  it('lists only the caller\'s own departments, ignoring a collegeId override', async () => {
    const plain = await request(app).get(`${API}/departments`).set(bearer(A.t.admin));
    const spoofed = await request(app).get(`${API}/departments?collegeId=${B.college.id}`).set(bearer(A.t.admin));
    for (const res of [plain, spoofed]) {
      expect(res.status).toBe(200);
      const ids = res.body.data.map((d: any) => d.id);
      expect(ids).toContain(A.dept.id);
      expect(ids).not.toContain(B.dept.id);
    }
  });

  it.each(['organizer', 'judge', 'student'] as const)('%s of college A cannot read a department of college B (404)', async (role) => {
    expect((await request(app).get(`${API}/departments/${B.dept.id}`).set(bearer(A.t[role]))).status).toBe(404);
  });

  it('college A admin cannot read, modify or archive a department of college B', async () => {
    expect((await request(app).get(`${API}/departments/${B.dept.id}`).set(bearer(A.t.admin))).status).toBe(404);
    expect((await request(app).patch(`${API}/departments/${B.dept.id}`).set(bearer(A.t.admin)).send({ name: 'Hijacked' })).status).toBe(404);
    expect((await request(app).delete(`${API}/departments/${B.dept.id}`).set(bearer(A.t.admin))).status).toBe(404);
    const untouched = await Department.findById(B.dept._id);
    expect(untouched!.name).toBe(B.dept.name);
    expect(untouched!.isActive).toBe(true);
  });

  it('a new department always lands in the creator\'s college; an explicit collegeId is rejected', async () => {
    const forged = await request(app).post(`${API}/departments`).set(bearer(A.t.admin)).send({ name: 'Smuggled', code: 'SMUG', collegeId: B.college.id });
    expect(forged.status).toBe(400);
    const ok = await request(app).post(`${API}/departments`).set(bearer(A.t.admin)).send({ name: 'Legit', code: 'LEGIT' });
    expect(ok.status).toBe(201);
    expect(ok.body.data.collegeId).toBe(A.college.id);
  });

  it('the same department code can exist in different colleges but not twice in one', async () => {
    const a = await request(app).post(`${API}/departments`).set(bearer(A.t.admin)).send({ name: 'Physics', code: 'PHY' });
    const b = await request(app).post(`${API}/departments`).set(bearer(B.t.admin)).send({ name: 'Physics', code: 'PHY' });
    const dup = await request(app).post(`${API}/departments`).set(bearer(A.t.admin)).send({ name: 'Physics Two', code: 'PHY' });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(dup.status).toBe(409);
  });

  it('a head of department must belong to the same college', async () => {
    const res = await request(app).patch(`${API}/departments/${A.dept.id}`).set(bearer(A.t.admin)).send({ hodUserId: B.admin.id });
    expect(res.status).toBe(400);
  });
});

describe('cross-college isolation — users', () => {
  it('lists only users of the caller\'s own college, even with a spoofed collegeId filter', async () => {
    for (const q of ['', `?collegeId=${B.college.id}`]) {
      const res = await request(app).get(`${API}/users${q}`).set(bearer(A.t.admin));
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBeGreaterThan(0);
      for (const u of res.body.data) expect(u.collegeId.id ?? u.collegeId).toBe(A.college.id);
    }
  });

  it('does not reveal or alter users of another college', async () => {
    const target = B.student;
    expect((await request(app).get(`${API}/users/${target.id}`).set(bearer(A.t.admin))).status).toBe(404);
    expect((await request(app).patch(`${API}/users/${target.id}`).set(bearer(A.t.admin)).send({ name: 'Pwned' })).status).toBe(404);
    expect((await request(app).patch(`${API}/users/${target.id}/role`).set(bearer(A.t.admin)).send({ role: 'judge' })).status).toBe(404);
    expect((await request(app).post(`${API}/users/${target.id}/suspend`).set(bearer(A.t.admin)).send({})).status).toBe(404);
    expect((await request(app).post(`${API}/users/${target.id}/reactivate`).set(bearer(A.t.admin))).status).toBe(404);
    const fresh = await User.findById(target._id);
    expect(fresh!.name).toBe(target.name);
    expect(fresh!.role).toBe('student');
    expect(fresh!.status).toBe('active');
  });

  it('a 404 for another tenant is indistinguishable from a 404 for a non-existent id (no existence oracle)', async () => {
    const foreign = await request(app).get(`${API}/users/${B.student.id}`).set(bearer(A.t.admin));
    const missing = await request(app).get(`${API}/users/${new mongoose.Types.ObjectId()}`).set(bearer(A.t.admin));
    expect(foreign.status).toBe(missing.status);
    expect(foreign.body.error).toEqual(missing.body.error);
  });

  it('a department from another college cannot be assigned to a user', async () => {
    const res = await request(app).patch(`${API}/users/${A.student.id}`).set(bearer(A.t.admin)).send({ departmentId: B.dept.id });
    expect(res.status).toBe(400);
    const own = await request(app).patch(`${API}/users/me`).set(bearer(A.t.student)).send({ departmentId: B.dept.id });
    expect(own.status).toBe(400);
  });

  it('super admin sees every college and can narrow by collegeId', async () => {
    const all = await request(app).get(`${API}/users?limit=100`).set(bearer(root.token));
    const colleges = new Set(all.body.data.map((u: any) => u.collegeId?.id).filter(Boolean));
    expect(colleges.has(A.college.id) && colleges.has(B.college.id)).toBe(true);
    const narrowed = await request(app).get(`${API}/users?collegeId=${B.college.id}&limit=100`).set(bearer(root.token));
    for (const u of narrowed.body.data) expect(u.collegeId.id).toBe(B.college.id);
  });
});

describe('cross-college isolation — college profile, audit logs, stats', () => {
  it('a college admin can read and edit only their own college', async () => {
    expect((await request(app).get(`${API}/colleges/${A.college.id}`).set(bearer(A.t.admin))).status).toBe(200);
    expect((await request(app).get(`${API}/colleges/${B.college.id}`).set(bearer(A.t.admin))).status).toBe(404);
    expect((await request(app).patch(`${API}/colleges/${B.college.id}`).set(bearer(A.t.admin)).send({ website: 'https://evil.example' })).status).toBe(404);
    const own = await request(app).patch(`${API}/colleges/${A.college.id}`).set(bearer(A.t.admin)).send({ website: 'https://a.example.edu', signatoryName: 'Dr. A' });
    expect(own.status).toBe(200);
  });

  it('students and staff can read their own college but not another', async () => {
    for (const role of ['organizer', 'judge', 'student'] as const) {
      expect((await request(app).get(`${API}/colleges/${A.college.id}`).set(bearer(A.t[role]))).status).toBe(200);
      expect((await request(app).get(`${API}/colleges/${B.college.id}`).set(bearer(A.t[role]))).status).toBe(404);
    }
  });

  it('only a platform admin may rename a college or change its code', async () => {
    expect((await request(app).patch(`${API}/colleges/${A.college.id}`).set(bearer(A.t.admin)).send({ name: 'Renamed College' })).status).toBe(403);
    expect((await request(app).patch(`${API}/colleges/${A.college.id}`).set(bearer(A.t.admin)).send({ code: 'HACK' })).status).toBe(403);
    expect((await request(app).patch(`${API}/colleges/${A.college.id}`).set(bearer(root.token)).send({ name: `Renamed ${uid()}` })).status).toBe(200);
  });

  it('audit logs are confined to the caller\'s college', async () => {
    await request(app).post(`${API}/departments`).set(bearer(A.t.admin)).send({ name: 'Audit A', code: 'AUDA' });
    await request(app).post(`${API}/departments`).set(bearer(B.t.admin)).send({ name: 'Audit B', code: 'AUDB' });
    for (const q of ['', `&collegeId=${B.college.id}`]) {
      const res = await request(app).get(`${API}/audit-logs?limit=100${q}`).set(bearer(A.t.admin));
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBeGreaterThan(0);
      for (const entry of res.body.data) expect(entry.collegeId).toBe(A.college.id);
    }
    const all = await request(app).get(`${API}/audit-logs?limit=100`).set(bearer(root.token));
    const seen = new Set(all.body.data.map((e: any) => e.collegeId));
    expect(seen.has(A.college.id) && seen.has(B.college.id)).toBe(true);
  });

  it('stats only count the caller\'s own tenant', async () => {
    const a = await request(app).get(`${API}/stats/overview`).set(bearer(A.t.admin));
    const expected = await User.countDocuments({ collegeId: A.college._id });
    expect(a.body.data.scope).toBe('college');
    expect(a.body.data.users.total).toBe(expected);
    const platform = await request(app).get(`${API}/stats/overview`).set(bearer(root.token));
    expect(platform.body.data.scope).toBe('platform');
    expect(platform.body.data.users.total).toBeGreaterThan(expected);
  });
});

describe('tenant lifecycle effects', () => {
  it('suspending a college cuts off all its users immediately, without affecting others', async () => {
    const X = await makeTenant();
    const res = await request(app).post(`${API}/colleges/${X.college.id}/suspend`).set(bearer(root.token)).send({ reason: 'Policy breach' });
    expect(res.status).toBe(200);
    for (const role of ['admin', 'organizer', 'judge', 'student'] as const) {
      const me = await request(app).get(`${API}/auth/me`).set(bearer(X.t[role]));
      expect(me.status).toBe(403);
      expect(me.body.error.code).toBe('COLLEGE_INACTIVE');
    }
    expect((await request(app).get(`${API}/auth/me`).set(bearer(A.t.admin))).status).toBe(200);
    await request(app).post(`${API}/colleges/${X.college.id}/reactivate`).set(bearer(root.token)).send({});
    expect((await request(app).get(`${API}/auth/me`).set(bearer(X.t.admin))).status).toBe(200);
  });

  it('external students (no college) cannot access any tenant data', async () => {
    const ext = await makeUser({ role: 'student' });
    const token = (await request(app).post(`${API}/auth/login`).send({ email: ext.email, password: PASSWORD })).body.data.accessToken;
    expect((await request(app).get(`${API}/departments`).set(bearer(token))).status).toBe(403);
    expect((await request(app).get(`${API}/colleges/${A.college.id}`).set(bearer(token))).status).toBe(404);
  });
});

describe('scopeFilter helper (unit)', () => {
  const auth = (role: any, collegeId: string | null) => ({ userId: 'u', role, collegeId, departmentId: null, email: 'e', name: 'n' });

  it('overwrites a caller-supplied collegeId for tenant users', () => {
    const f: any = scopeFilter(auth('college_admin', A.college.id), { collegeId: B.college._id, name: 'x' });
    expect(String(f.collegeId)).toBe(A.college.id);
    expect(f.name).toBe('x');
  });

  it('refuses callers with no tenant and leaves platform admins unrestricted', () => {
    expect(() => scopeFilter(auth('student', null), {})).toThrow();
    expect((scopeFilter(auth('super_admin', null), { a: 1 }) as any).collegeId).toBeUndefined();
    expect(String((scopeFilter(auth('super_admin', null), {}, { narrowTo: B.college.id }) as any).collegeId)).toBe(B.college.id);
  });

  it('narrowTo is ignored for tenant users', () => {
    const f: any = scopeFilter(auth('organizer', A.college.id), {}, { narrowTo: B.college.id });
    expect(String(f.collegeId)).toBe(A.college.id);
  });
});

describe('audit trail of isolation attempts', () => {
  it('logs successful sensitive actions with the right tenant', async () => {
    const entry = await AuditLog.findOne({ action: 'department.create', collegeId: A.college._id });
    expect(entry).toBeTruthy();
    expect(entry!.actorRole).toBe('college_admin');
    expect(PASSWORD).toBeTruthy();
  });
});
