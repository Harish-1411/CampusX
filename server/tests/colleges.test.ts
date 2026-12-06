import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { AuditLog, College, User } from '../src/models';
import { outbox } from '../src/utils/mailer';
import { API, PASSWORD, app, bearer, loginRaw, makeCollege, makeSuperAdmin, makeTenant, uid } from './helpers';

let root: Awaited<ReturnType<typeof makeSuperAdmin>>;
beforeAll(async () => {
  root = await makeSuperAdmin();
});

const application = (overrides: Record<string, unknown> = {}) => {
  const n = uid();
  return {
    college: { name: `Applicant College ${n}`, code: n.slice(0, 8).toUpperCase(), address: { city: 'Madurai', state: 'Tamil Nadu' }, ...overrides },
    admin: { name: 'Principal Admin', email: `principal.${n}@test.example`, password: PASSWORD },
  };
};

describe('college application & approval workflow', () => {
  it('public application creates a pending college and a pending admin who cannot sign in', async () => {
    const body = application();
    const res = await request(app).post(`${API}/colleges/apply`).send(body);
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('pending');
    const college = await College.findById(res.body.data.id);
    const admin = await User.findOne({ email: body.admin.email });
    expect(admin!.role).toBe('college_admin');
    expect(admin!.status).toBe('pending_approval');
    expect(String(admin!.collegeId)).toBe(college!.id);
    expect(String(college!.adminUserId)).toBe(admin!.id);
    const login = await loginRaw(body.admin.email);
    expect(login.status).toBe(403);
    expect(login.body.error.code).toBe('ACCOUNT_PENDING');
  });

  it('application cannot smuggle status, adminUserId or role', async () => {
    const body: any = application();
    body.college.status = 'active';
    expect((await request(app).post(`${API}/colleges/apply`).send(body)).status).toBe(400);
    const body2: any = application();
    body2.admin.role = 'super_admin';
    expect((await request(app).post(`${API}/colleges/apply`).send(body2)).status).toBe(400);
  });

  it('rejects duplicate college names (case-insensitive), codes and admin e-mails — atomically', async () => {
    const first = application();
    expect((await request(app).post(`${API}/colleges/apply`).send(first)).status).toBe(201);
    const dupName = application({ name: first.college.name.toUpperCase() });
    expect((await request(app).post(`${API}/colleges/apply`).send(dupName)).status).toBe(409);
    const dupCode = application({ code: first.college.code.toLowerCase() });
    expect((await request(app).post(`${API}/colleges/apply`).send(dupCode)).status).toBe(409);
    const dupEmail = application();
    dupEmail.admin.email = first.admin.email;
    expect((await request(app).post(`${API}/colleges/apply`).send(dupEmail)).status).toBe(409);
    // The failed attempts must not leave orphan colleges or users behind (transaction rolled back).
    expect(await College.countDocuments({ name: first.college.name })).toBe(1); // only the original exists
    expect(await College.countDocuments({ name: dupEmail.college.name })).toBe(0);
    expect(await User.countDocuments({ email: dupName.admin.email })).toBe(0);
    expect(await User.countDocuments({ email: dupCode.admin.email })).toBe(0);
    expect(await College.countDocuments({ code: first.college.code })).toBe(1);
  });

  it('super admin approves: college and admin become active, admin is e-mailed and can sign in', async () => {
    const body = application();
    const { body: applied } = await request(app).post(`${API}/colleges/apply`).send(body);
    const res = await request(app).post(`${API}/colleges/${applied.data.id}/approve`).set(bearer(root.token)).send({});
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('active');
    expect((await loginRaw(body.admin.email)).status).toBe(200);
    expect(outbox.some((m) => m.to === body.admin.email && /live on CampusX/.test(m.subject))).toBe(true);
    const log = await AuditLog.findOne({ action: 'college.approve', entityId: applied.data.id });
    expect(log!.actorRole).toBe('super_admin');
  });

  it('rejection requires a reason and keeps the admin locked out', async () => {
    const body = application();
    const { body: applied } = await request(app).post(`${API}/colleges/apply`).send(body);
    expect((await request(app).post(`${API}/colleges/${applied.data.id}/reject`).set(bearer(root.token)).send({})).status).toBe(400);
    expect((await request(app).post(`${API}/colleges/${applied.data.id}/reject`).set(bearer(root.token)).send({ reason: 'Could not verify accreditation' })).status).toBe(200);
    const login = await loginRaw(body.admin.email);
    expect(login.status).toBe(403);
    const college = await College.findById(applied.data.id);
    expect(college!.status).toBe('rejected');
    expect(college!.statusReason).toContain('accreditation');
  });

  it('enforces valid status transitions only', async () => {
    const pending = await makeCollege({ status: 'pending' });
    const active = await makeCollege();
    const expectConflict = async (id: string, action: string) => {
      const res = await request(app).post(`${API}/colleges/${id}/${action}`).set(bearer(root.token)).send({ reason: 'because' });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('INVALID_TRANSITION');
    };
    await expectConflict(pending.id, 'suspend');
    await expectConflict(pending.id, 'reactivate');
    await expectConflict(active.id, 'approve');
    await expectConflict(active.id, 'reject');
    await expectConflict(active.id, 'reactivate');
    expect((await request(app).post(`${API}/colleges/64b000000000000000000000/approve`).set(bearer(root.token)).send({})).status).toBe(404);
  });

  it('two concurrent approvals: exactly one succeeds', async () => {
    const pending = await makeCollege({ status: 'pending' });
    const [a, b] = await Promise.all([
      request(app).post(`${API}/colleges/${pending.id}/approve`).set(bearer(root.token)).send({}),
      request(app).post(`${API}/colleges/${pending.id}/approve`).set(bearer(root.token)).send({}),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });

  it('suspend (reason required) blocks existing sessions and refresh; reactivate restores access', async () => {
    const t = await makeTenant();
    expect((await request(app).post(`${API}/colleges/${t.college.id}/suspend`).set(bearer(root.token)).send({})).status).toBe(400);
    expect((await request(app).post(`${API}/colleges/${t.college.id}/suspend`).set(bearer(root.token)).send({ reason: 'Unpaid invoices' })).status).toBe(200);
    expect((await request(app).get(`${API}/auth/me`).set(bearer(t.t.organizer))).status).toBe(403);
    expect((await loginRaw(t.student.email)).status).toBe(403);
    expect((await request(app).post(`${API}/colleges/${t.college.id}/reactivate`).set(bearer(root.token)).send({})).status).toBe(200);
    expect((await loginRaw(t.student.email)).status).toBe(200);
  });
});

describe('college directory', () => {
  it('public directory lists only active colleges and exposes no private fields', async () => {
    const active = await makeCollege({ name: `Visible College ${uid()}`, contactEmail: 'secret@college.example', signatoryName: 'Hidden Name' });
    const pending = await makeCollege({ name: `Hidden Pending ${uid()}`, status: 'pending' });
    const suspended = await makeCollege({ name: `Hidden Suspended ${uid()}`, status: 'suspended' });
    const res = await request(app).get(`${API}/colleges/public?limit=100`);
    expect(res.status).toBe(200);
    const ids = res.body.data.map((c: any) => c.id);
    expect(ids).toContain(active.id);
    expect(ids).not.toContain(pending.id);
    expect(ids).not.toContain(suspended.id);
    const json = JSON.stringify(res.body);
    for (const field of ['contactEmail', 'signatoryName', 'adminUserId', 'statusReason', 'secret@college.example']) expect(json).not.toContain(field);
  });

  it('public directory supports search and pagination', async () => {
    const marker = `Zephyr${uid()}`;
    await makeCollege({ name: `${marker} Institute` });
    const res = await request(app).get(`${API}/colleges/public?search=${marker}`);
    expect(res.body.data).toHaveLength(1);
    const paged = await request(app).get(`${API}/colleges/public?limit=1&page=1`);
    expect(paged.body.data).toHaveLength(1);
    expect(paged.body.meta.limit).toBe(1);
    expect(paged.body.meta.totalPages).toBeGreaterThanOrEqual(1);
  });

  it('platform list supports status filtering and is super-admin only', async () => {
    await makeCollege({ status: 'pending' });
    const res = await request(app).get(`${API}/colleges?status=pending`).set(bearer(root.token));
    expect(res.status).toBe(200);
    for (const c of res.body.data) expect(c.status).toBe('pending');
    expect((await request(app).get(`${API}/colleges?status=bogus`).set(bearer(root.token))).status).toBe(400);
    expect((await request(app).get(`${API}/colleges?status[$ne]=active`).set(bearer(root.token))).status).toBe(400);
  });
});
