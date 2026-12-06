import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { AuditLog } from '../src/models';
import { recordAudit } from '../src/modules/audit/audit.service';
import { env } from '../src/config/env';
import { API, app, bearer, get, makeSuperAdmin, makeTenant, send } from './slice8.helpers';

const seed = async (collegeId: unknown, rows: { action: string; email?: string; outcome?: string; at?: Date; entityId?: string }[]) => {
  for (const r of rows) await AuditLog.create({ collegeId: collegeId ?? null, action: r.action, actorEmail: r.email, actorRole: 'college_admin', outcome: r.outcome ?? 'success', entityId: r.entityId, createdAt: r.at ?? new Date() });
};

describe('audit log views', () => {
  it('searches, filters by action/actor/date/outcome and paginates, newest first', async () => {
    const t = await makeTenant();
    await seed(t.college._id, [
      { action: 'event.create', email: 'asha@alpha.example', at: new Date('2026-03-01T10:00:00Z') },
      { action: 'event.publish', email: 'asha@alpha.example', at: new Date('2026-03-02T10:00:00Z') },
      { action: 'certificate.issue', email: 'ravi@alpha.example', at: new Date('2026-03-03T10:00:00Z'), outcome: 'failure' },
      { action: 'user.suspend', email: 'ravi@alpha.example', at: new Date('2026-03-04T10:00:00Z'), entityId: 'abcabcabcabcabcabcabcabc' },
    ]);
    const q = async (qs: string) => (await get(t.t.admin, `/audit-logs?${qs}`)).body;
    expect((await q('q=event')).data.map((e: any) => e.action)).toEqual(['event.publish', 'event.create']);
    expect((await q('actor=RAVI')).data).toHaveLength(2);
    expect((await q('actor=ravi&outcome=failure')).data.map((e: any) => e.action)).toEqual(['certificate.issue']);
    expect((await q('q=alpha.example&from=2026-03-02T00:00:00Z&to=2026-03-03T23:59:59Z')).data).toHaveLength(2);
    expect((await q('actionPrefix=certificate.')).data).toHaveLength(1);
    expect((await q('q=.*')).data).toHaveLength(0);                       // regex characters are literal, not patterns
    const p1 = await q('limit=2&page=1'), p2 = await q('limit=2&page=2');
    expect(p1.meta).toMatchObject({ page: 1, limit: 2 }); expect(p1.meta.total).toBeGreaterThanOrEqual(4);
    expect(new Set([...p1.data, ...p2.data].map((e: any) => e.id)).size).toBe(4);
    expect((await get(t.t.admin, '/audit-logs?from=2026-03-05&to=2026-03-01')).status).toBe(400);
    expect((await get(t.t.admin, '/audit-logs?actorId=bad')).status).toBe(400);
  });

  it('keeps college and platform visibility separate', async () => {
    const a = await makeTenant(), b = await makeTenant(); const sa = await makeSuperAdmin();
    await seed(a.college._id, [{ action: 'marker.alpha' }]); await seed(b.college._id, [{ action: 'marker.beta' }]); await seed(null, [{ action: 'marker.platform' }]);
    const names = async (tok: string, qs = '') => (await get(tok, `/audit-logs?actionPrefix=marker.&${qs}`)).body.data.map((e: any) => e.action).sort();
    expect(await names(a.t.admin)).toEqual(['marker.alpha']);
    expect(await names(a.t.admin, `collegeId=${b.college.id}`)).toEqual(['marker.alpha']);      // a forged tenant id is ignored
    expect(await names(a.t.admin, 'platformOnly=true')).toEqual(['marker.alpha']);               // so is "platform only"
    expect(await names(sa.token)).toEqual(['marker.alpha', 'marker.beta', 'marker.platform']);
    expect(await names(sa.token, `collegeId=${b.college.id}`)).toEqual(['marker.beta']);
    expect(await names(sa.token, 'platformOnly=true')).toEqual(['marker.platform']);
    for (const tok of [a.t.student, a.t.organizer, a.t.judge]) expect((await get(tok, '/audit-logs')).status).toBe(403);
    const withTenant = (await get(sa.token, `/audit-logs?actionPrefix=marker.b`)).body.data[0];
    expect(withTenant.collegeId).toBe(b.college.id);
    expect(withTenant.tenant).toMatchObject({ id: b.college.id, name: b.college.name });
    expect((await get(a.t.admin, '/audit-logs?actionPrefix=marker.')).body.data[0].tenant).toBeUndefined(); // college admins get the original shape
  });
});

describe('audit immutability', () => {
  it('cannot be changed or deleted through the API or the application models', async () => {
    const t = await makeTenant(); const sa = await makeSuperAdmin();
    await recordAudit({ actor: { userId: t.admin.id, role: 'college_admin', email: t.admin.email }, collegeId: t.college.id, action: 'immutable.check' });
    const entry = (await AuditLog.findOne({ action: 'immutable.check' }))!;
    for (const tok of [t.t.admin, sa.token]) {
      for (const m of ['patch', 'put', 'delete', 'post'] as const) {
        const r = await request(app)[m](`${API}/audit-logs/${entry.id}`).set(bearer(tok)).send({ action: 'tampered' });
        expect([404, 405], `${m}`).toContain(r.status);
      }
    }
    expect((await request(app).delete(`${API}/audit-logs`).set(bearer(sa.token))).status).toBe(404);
    entry.action = 'tampered';
    await expect(entry.save()).rejects.toThrow(/immutable/);
    await expect(AuditLog.updateOne({ _id: entry._id }, { action: 'x' })).rejects.toThrow(/immutable/);
    await expect(AuditLog.updateMany({}, { action: 'x' })).rejects.toThrow(/immutable/);
    await expect(AuditLog.findOneAndUpdate({ _id: entry._id }, { action: 'x' })).rejects.toThrow(/immutable/);
    await expect(AuditLog.replaceOne({ _id: entry._id }, { action: 'x' })).rejects.toThrow(/immutable/);
    await expect(AuditLog.deleteOne({ _id: entry._id })).rejects.toThrow(/immutable/);
    await expect(AuditLog.deleteMany({})).rejects.toThrow(/immutable/);
    await expect(AuditLog.findOneAndDelete({ _id: entry._id })).rejects.toThrow(/immutable/);
    await expect(AuditLog.bulkWrite([{ updateOne: { filter: { _id: entry._id }, update: { action: 'x' } } }])).rejects.toThrow(/immutable/);
    await expect(AuditLog.bulkWrite([{ deleteOne: { filter: { _id: entry._id } } }])).rejects.toThrow(/immutable/);
    expect((await AuditLog.findById(entry._id))!.action).toBe('immutable.check');
  });

  it('records sensitive administrative actions of this slice', async () => {
    const t = await makeTenant(); const sa = await makeSuperAdmin();
    await send('patch', sa.token, `/platform/tenants/${t.college.id}/config`, { limits: { maxUsers: 9 } });
    await request(app).get(`${API}/reports/export?type=tenant_directory`).set(bearer(sa.token));
    await request(app).get(`${API}/reports/export?type=tenant_directory`).set(bearer(t.t.admin));
    const actions = (await AuditLog.find({ actorId: { $in: [sa.user._id, t.admin._id] } }).select('action outcome')).map((a) => `${a.action}:${a.outcome}`);
    expect(actions).toEqual(expect.arrayContaining(['tenant.config.update:success', 'report.export:success', 'report.export:denied']));
  });
});

describe('operational status', () => {
  it('is for platform administrators and reports real checks', async () => {
    const t = await makeTenant(); const sa = await makeSuperAdmin();
    expect((await get(t.t.admin, '/ops/status')).status).toBe(403);
    const r = await get(sa.token, '/ops/status');
    expect(r.status).toBe(200);
    const d = r.body.data;
    expect(d.status).toBe('ok');
    const byName = Object.fromEntries(d.checks.map((c: any) => [c.name, c]));
    expect(byName['Database connection']).toMatchObject({ status: 'ok' }); expect(byName['Database connection'].latencyMs).toBeTypeOf('number');
    expect(byName['Database read'].status).toBe('ok');
    expect(byName['Transactions'].status).toBe('ok');                       // the test database is a replica set
    expect(byName['AI provider'].status).toBe('info'); expect(d.runtime.node).toBe(process.version);
  });

  it('exposes no secrets, environment variables, connection strings or stack traces', async () => {
    const sa = await makeSuperAdmin();
    const text = JSON.stringify((await get(sa.token, '/ops/status')).body);
    for (const secret of [env.jwtAccessSecret, env.qrSecret, process.env.BOOTSTRAP_TOKEN!, 'mongodb://', '127.0.0.1', 'node_modules', ' at Object.']) expect(text).not.toContain(secret);
    expect(text).not.toMatch(/JWT_|BOOTSTRAP|SECRET|PASSWORD|API_KEY/i);
  });
});
