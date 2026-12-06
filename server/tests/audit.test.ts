import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { AuditLog } from '../src/models';
import { recordAudit, redact } from '../src/modules/audit/audit.service';
import { API, PASSWORD, app, bearer, loginRaw, makeSuperAdmin, makeTenant, makeUser, uid } from './helpers';

let T: Awaited<ReturnType<typeof makeTenant>>;
let root: Awaited<ReturnType<typeof makeSuperAdmin>>;
beforeAll(async () => {
  T = await makeTenant();
  root = await makeSuperAdmin();
});

describe('audit logging', () => {
  it('records login success and failure', async () => {
    const user = await makeUser({ role: 'student' });
    await loginRaw(user.email, 'Wrong-Password-1');
    await loginRaw(user.email);
    expect(await AuditLog.findOne({ action: 'auth.login_failed', actorId: user._id, outcome: 'failure' })).toBeTruthy();
    expect(await AuditLog.findOne({ action: 'auth.login', actorId: user._id, outcome: 'success' })).toBeTruthy();
  });

  it('records the lock-out event', async () => {
    const user = await makeUser({ role: 'student' });
    for (let i = 0; i < 5; i++) await loginRaw(user.email, 'Wrong-Password-1');
    expect(await AuditLog.findOne({ action: 'auth.lockout', actorId: user._id })).toBeTruthy();
  });

  it('records sensitive administrative actions with actor, entity and request id', async () => {
    const target = await makeUser({ role: 'student', collegeId: T.college._id });
    const res = await request(app).post(`${API}/users/${target.id}/suspend`).set(bearer(T.t.admin)).send({ reason: 'test' });
    const entry = await AuditLog.findOne({ action: 'user.suspend', entityId: target.id });
    expect(entry!.actorId!.toString()).toBe(T.admin.id);
    expect(entry!.requestId).toBe(res.headers['x-request-id']);
    expect(String(entry!.collegeId)).toBe(T.college.id);
    expect((entry!.metadata as any).reason).toBe('test');
  });

  it('never persists passwords, tokens or secrets', async () => {
    await recordAudit({ action: 'test.redaction', metadata: { password: 'hunter2', nested: { refreshToken: 'abc', authorization: 'Bearer x', safe: 'ok' }, list: [{ secretKey: 's' }] } });
    const entry = await AuditLog.findOne({ action: 'test.redaction' });
    const json = JSON.stringify(entry!.metadata);
    expect(json).not.toMatch(/hunter2|"abc"|Bearer x|"s"/);
    expect(json).toContain('[REDACTED]');
    expect(json).toContain('ok');
    expect(redact({ a: { passwordHash: 'x' } })).toEqual({ a: { passwordHash: '[REDACTED]' } });
  });

  it('is append-only: updates and deletes are rejected', async () => {
    const entry = await AuditLog.create({ action: 'test.immutable' });
    await expect(AuditLog.updateOne({ _id: entry._id }, { action: 'tampered' })).rejects.toThrow(/immutable/);
    await expect(AuditLog.findOneAndUpdate({ _id: entry._id }, { action: 'tampered' })).rejects.toThrow(/immutable/);
    await expect(AuditLog.deleteOne({ _id: entry._id })).rejects.toThrow(/immutable/);
    await expect(AuditLog.deleteMany({})).rejects.toThrow(/immutable/);
    entry.action = 'tampered';
    await expect(entry.save()).rejects.toThrow(/immutable/);
    expect((await AuditLog.findById(entry._id))!.action).toBe('test.immutable');
  });
});

describe('audit log API', () => {
  it('supports filtering and pagination, newest first', async () => {
    await request(app).post(`${API}/departments`).set(bearer(T.t.admin)).send({ name: `Filter ${uid()}`, code: 'FLT' });
    const res = await request(app).get(`${API}/audit-logs?action=department.create&limit=5`).set(bearer(T.t.admin));
    expect(res.status).toBe(200);
    for (const e of res.body.data) expect(e.action).toBe('department.create');
    const all = await request(app).get(`${API}/audit-logs?limit=100`).set(bearer(root.token));
    const times = all.body.data.map((e: any) => new Date(e.createdAt).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    expect((await request(app).get(`${API}/audit-logs?outcome=weird`).set(bearer(root.token))).status).toBe(400);
  });

  it('populates the actor without exposing secrets', async () => {
    const res = await request(app).get(`${API}/audit-logs?limit=20`).set(bearer(root.token));
    const json = JSON.stringify(res.body);
    expect(json).not.toContain('passwordHash');
    expect(json).not.toContain(PASSWORD);
  });
});
