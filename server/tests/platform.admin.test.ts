import { describe, expect, it } from 'vitest';
import { AuditLog, College, User } from '../src/models';
import { outbox } from '../src/utils/mailer';
import { at, award, certificate, get, makeSuperAdmin, makeTenant, makeUser, pastEvent, registrant, send, tokenFor } from './slice8.helpers';

describe('tenant directory', () => {
  it('lists, filters, searches and paginates colleges with usage and limits', async () => {
    const sa = await makeSuperAdmin();
    const a = await makeTenant(); const b = await makeTenant();
    await College.updateOne({ _id: b.college._id }, { status: 'suspended' });
    await send('patch', sa.token, `/platform/tenants/${a.college.id}/config`, { limits: { maxUsers: 4 } });
    const one = await get(sa.token, `/platform/tenants?search=${encodeURIComponent(a.college.code)}`);
    expect(one.body.data).toHaveLength(1);
    expect(one.body.data[0]).toMatchObject({ id: a.college.id, status: 'active', usage: { maxUsers: 4, registrations: 0 }, limits: { maxUsers: 4 }, limitState: 'reached' });
    const susp = await get(sa.token, '/platform/tenants?status=suspended&limit=100');
    expect(susp.body.data.every((c: any) => c.status === 'suspended')).toBe(true);
    expect(susp.body.data.map((c: any) => c.id)).toContain(b.college.id);
    const p1 = await get(sa.token, '/platform/tenants?limit=1&page=1'); const p2 = await get(sa.token, '/platform/tenants?limit=1&page=2');
    expect(p1.body.meta).toMatchObject({ page: 1, limit: 1 }); expect(p1.body.meta.total).toBeGreaterThanOrEqual(2);
    expect(p1.body.data[0].id).not.toBe(p2.body.data[0].id);
    expect((await get(sa.token, '/platform/tenants?status=bogus')).status).toBe(400);
    expect((await get(sa.token, '/platform/tenants?limit=500')).status).toBe(400);
  });

  it('shows one tenant’s people and activity as aggregates — never names, e-mails or content', async () => {
    const sa = await makeSuperAdmin(); const t = await makeTenant();
    await College.updateOne({ _id: t.college._id }, { adminUserId: t.admin._id });
    const ev = await pastEvent(t, new Date(Date.now() - 3 * 86_400_000));
    const reg = await registrant(t, ev, new Date()); await certificate(ev, reg.user, new Date()); await award(reg.user, t.college._id, new Date(), 5);
    const r = (await get(sa.token, `/platform/tenants/${t.college.id}`)).body.data;
    expect(r.people.byRole.student).toMatchObject({ active: 2 }); expect(r.people.total).toBe(5);
    expect(r.activityLast30Days).toMatchObject({ registrations: 1, certificatesIssued: 1 });
    expect(r.usage.limits).toHaveLength(4);
    const text = JSON.stringify(r);
    for (const u of [t.student, reg.user, t.organizer, t.judge]) { expect(text).not.toContain(u.email); expect(text).not.toContain(u.name); }
    expect(r.college.admin.email).toBe(t.admin.email); // the college's administrator is the platform's contact, as in the colleges list
    expect((await get(sa.token, '/platform/tenants/000000000000000000000000')).status).toBe(404);
    expect((await get(sa.token, '/platform/tenants/nope')).status).toBe(400);
  });
});

describe('onboarding', () => {
  const body = (o: Record<string, unknown> = {}) => ({ college: { name: `Onboarded College ${Math.random().toString(36).slice(2, 8)}`, code: `OB${Math.floor(Math.random() * 9000 + 1000)}`, type: 'university' }, admin: { name: 'Dean Dara', email: `dean.${Math.random().toString(36).slice(2)}@new.example` }, ...o });

  it('creates an active college and an invited administrator, applies the configuration and audits it', async () => {
    const sa = await makeSuperAdmin(); const b = body({ config: { limits: { maxUsers: 25 }, features: { ai: false } } });
    const res = await send('post', sa.token, '/platform/tenants', b);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'active', invited: true, config: { limits: { maxUsers: 25 }, features: { ai: false } } });
    const college = (await College.findById(res.body.data.id))!;
    expect(college.status).toBe('active');
    const admin = (await User.findById(res.body.data.adminId))!;
    expect(admin).toMatchObject({ role: 'college_admin', status: 'active' }); expect(String(admin.collegeId)).toBe(college.id);
    expect(outbox.some((m) => m.to === (b.admin as any).email)).toBe(true);
    expect(await AuditLog.countDocuments({ action: 'tenant.onboard', entityId: college.id })).toBe(1);
    expect(await AuditLog.countDocuments({ action: 'college.approve', entityId: college.id })).toBe(1);
  });

  it('can leave the college pending, rejects duplicates and bad input, and is closed to college admins', async () => {
    const sa = await makeSuperAdmin(); const t = await makeTenant();
    const pending = await send('post', sa.token, '/platform/tenants', body({ activate: false }));
    expect(pending.status).toBe(201); expect(pending.body.data.status).toBe('pending');
    const dupe = body(); (dupe.admin as any).email = t.admin.email;
    expect((await send('post', sa.token, '/platform/tenants', dupe)).status).toBe(409);
    expect((await send('post', sa.token, '/platform/tenants', body({ bogus: 1 }))).status).toBe(400);
    expect((await send('post', sa.token, '/platform/tenants', body({ config: { limits: { maxUsers: -3 } } }))).status).toBe(400);
    expect((await send('post', t.t.admin, '/platform/tenants', body())).status).toBe(403);
  });

  it('lets an administrator who supplied a password sign in at once', async () => {
    const sa = await makeSuperAdmin(); const email = `pw.${Math.random().toString(36).slice(2)}@new.example`;
    const res = await send('post', sa.token, '/platform/tenants', body({ admin: { name: 'Dean Pat', email, password: 'Str0ngPassw0rd!' } }));
    expect(res.body.data.invited).toBe(false);
    expect(await tokenFor({ email })).toBeTruthy();
  });
});

describe('status management reuses the existing college workflow', () => {
  it('suspends a tenant (people can no longer sign in) and reactivates it, all audited', async () => {
    const sa = await makeSuperAdmin(); const t = await makeTenant();
    expect((await send('post', sa.token, `/colleges/${t.college.id}/suspend`, { reason: 'Unpaid pilot' })).status).toBe(200);
    expect((await get(t.t.admin, '/tenant/usage')).status).toBe(403);
    expect((await send('post', sa.token, `/colleges/${t.college.id}/reactivate`, {})).status).toBe(200);
    expect((await get(t.t.admin, '/tenant/usage')).status).toBe(200);
    expect(await AuditLog.countDocuments({ collegeId: t.college._id, action: { $in: ['college.suspend', 'college.reactivate'] } })).toBe(2);
  });
});

describe('platform overview', () => {
  it('reports real totals, recent activity and limit pressure', async () => {
    const sa = await makeSuperAdmin(); const t = await makeTenant();
    await send('patch', sa.token, `/platform/tenants/${t.college.id}/config`, { limits: { maxUsers: 4 } });
    const ev = await pastEvent(t, new Date(Date.now() - 86_400_000)); await registrant(t, ev, new Date());
    const o = (await get(sa.token, '/platform/overview')).body.data;
    expect(o.tenants.byStatus.active).toBeGreaterThanOrEqual(1);
    expect(o.tenants.withLimitsConfigured).toBeGreaterThanOrEqual(1); expect(o.tenants.atOrOverLimit).toBeGreaterThanOrEqual(1);
    expect(o.users.byRole.student).toBeGreaterThanOrEqual(2);
    expect(o.last24Hours.registrations).toBeGreaterThanOrEqual(1);
    expect(o.last24Hours.auditByOutcome).toBeTypeOf('object');
    const text = JSON.stringify(o);
    expect(text).not.toContain(t.student.email);
  });
});
