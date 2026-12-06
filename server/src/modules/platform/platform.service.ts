import crypto from 'node:crypto';
import type { Request } from 'express';
import mongoose from 'mongoose';
import { TENANT_LIMIT_KEYS, usageState, type TenantLimitKey } from '@campusx/shared';
import { AIUsageLog, AttendanceRecord, AuditLog, Certificate, College, Event, Message, Notification, Registration, TenantConfig, TenantUsageCounter, User } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { buildMeta } from '../../utils/response';
import { escapeRegex } from '../../utils/validation';
import { recordAudit } from '../audit/audit.service';
import { applyForCollege, reviewCollege } from '../colleges/colleges.service';
import { sendPasswordSetupEmail } from '../auth/auth.service';
import { getTenantConfig, updateTenantConfig, toView, type ConfigPatch } from '../tenants/tenant.config';
import { getTenantUsage, type TenantUsageView } from '../tenants/tenant.usage';
import { utcMonth } from '../tenants/tenant.limits';

const oid = (v: unknown) => new mongoose.Types.ObjectId(String(v));
const DAY = 86_400_000;

/** Per-tenant counts for a set of colleges: grouped queries over just those ids, so a page of 100 tenants costs six queries. */
async function batchUsage(ids: mongoose.Types.ObjectId[]) {
  const by = async (p: Promise<any[]>) => new Map((await p).map((r) => [String(r._id), r.n as number]));
  const [users, events, certs, regs, ai, cfgs] = await Promise.all([
    by(User.aggregate([{ $match: { collegeId: { $in: ids }, status: { $in: ['active', 'pending_approval', 'suspended'] } } }, { $group: { _id: '$collegeId', n: { $sum: 1 } } }])),
    by(Event.aggregate([{ $match: { collegeId: { $in: ids }, status: { $ne: 'cancelled' } } }, { $group: { _id: '$collegeId', n: { $sum: 1 } } }])),
    by(Certificate.aggregate([{ $match: { collegeId: { $in: ids }, status: 'valid' } }, { $group: { _id: '$collegeId', n: { $sum: 1 } } }])),
    by(Registration.aggregate([{ $match: { collegeId: { $in: ids }, status: 'confirmed' } }, { $group: { _id: '$collegeId', n: { $sum: 1 } } }])),
    TenantUsageCounter.find({ collegeId: { $in: ids }, period: utcMonth() }).select('collegeId aiRequests').lean().then((rows) => new Map(rows.map((r) => [String(r.collegeId), r.aiRequests]))),
    TenantConfig.find({ collegeId: { $in: ids } }).lean(),
  ]);
  const cfg = new Map(cfgs.map((c) => [String(c.collegeId), c]));
  return (id: unknown) => {
    const k = String(id), config = toView(k, cfg.get(k) ?? null);
    const used = { maxUsers: users.get(k) ?? 0, maxEvents: events.get(k) ?? 0, maxCertificates: certs.get(k) ?? 0, maxAiRequestsPerMonth: ai.get(k) ?? 0 } as Record<TenantLimitKey, number>;
    const order = ['ok', 'unlimited', 'warning', 'reached', 'over'];
    const worst = TENANT_LIMIT_KEYS.map((key) => usageState(used[key], config.limits[key])).reduce((a, b) => (order.indexOf(b) > order.indexOf(a) ? b : a), 'unlimited' as string);
    return { used, registrations: regs.get(k) ?? 0, config, worstState: worst };
  };
}

export interface DirectoryQuery { status?: string; search?: string; sort?: 'name' | 'newest'; page?: number; limit?: number }

export async function listTenants(q: DirectoryQuery & { page: number; limit: number }) {
  const filter: Record<string, unknown> = {};
  if (q.status) filter.status = q.status;
  if (q.search) { const r = new RegExp(escapeRegex(q.search), 'i'); filter.$or = [{ name: r }, { code: r }, { 'address.city': r }]; }
  const sort: any = q.sort === 'newest' ? { createdAt: -1, _id: 1 } : { name: 1 };
  const [rows, total] = await Promise.all([
    College.find(filter).sort(sort).collation({ locale: 'en', strength: 2 }).skip((q.page - 1) * q.limit).limit(q.limit).select('name code type status address.city createdAt adminUserId').populate('adminUserId', 'name email status').lean(),
    College.countDocuments(filter),
  ]);
  const usage = await batchUsage(rows.map((c) => c._id));
  const items = rows.map((c: any) => {
    const u = usage(c._id);
    return { id: String(c._id), name: c.name, code: c.code, type: c.type, status: c.status, city: c.address?.city ?? null, createdAt: c.createdAt, admin: c.adminUserId ? { name: c.adminUserId.name, email: c.adminUserId.email, status: c.adminUserId.status } : null, usage: { ...u.used, registrations: u.registrations }, limits: u.config.limits, features: u.config.features, limitState: u.worstState };
  });
  return { items, meta: buildMeta(q.page, q.limit, total) };
}

/** Flat directory rows for the CSV export (no admin personal details). */
export async function directoryRows(q: DirectoryQuery, max: number) {
  const filter: Record<string, unknown> = {};
  if (q.status) filter.status = q.status;
  if (q.search) { const r = new RegExp(escapeRegex(q.search), 'i'); filter.$or = [{ name: r }, { code: r }, { 'address.city': r }]; }
  const [colleges, total] = await Promise.all([College.find(filter).sort({ name: 1 }).collation({ locale: 'en', strength: 2 }).limit(max).select('name code status address.city createdAt').lean(), College.countDocuments(filter)]);
  const usage = await batchUsage(colleges.map((c) => c._id));
  return { total, rows: colleges.map((c: any) => { const u = usage(c._id); return { name: c.name as string, code: c.code as string, status: c.status as string, city: (c.address?.city ?? '') as string, users: u.used.maxUsers, events: u.used.maxEvents, certificates: u.used.maxCertificates, aiRequests: u.used.maxAiRequestsPerMonth, limits: u.config.limits, createdAt: new Date(c.createdAt).toISOString() }; }) };
}

export async function getTenant(id: string) {
  if (!mongoose.isValidObjectId(id)) throw Errors.notFound();
  const college: any = await College.findById(id).populate('adminUserId', 'name email status').lean();
  if (!college) throw Errors.notFound();
  const cid = college._id, since = new Date(Date.now() - 30 * DAY);
  const [usage, roles, activity] = await Promise.all([
    getTenantUsage(id) as Promise<TenantUsageView>,
    // Aggregate role/status counts only — no names or e-mails of the college's people.
    User.aggregate([{ $match: { collegeId: cid } }, { $group: { _id: { role: '$role', status: '$status' }, n: { $sum: 1 } } }]),
    Promise.all([
      Event.countDocuments({ collegeId: cid, createdAt: { $gte: since } }), Registration.countDocuments({ collegeId: cid, registeredAt: { $gte: since } }),
      AttendanceRecord.countDocuments({ collegeId: cid, status: { $in: ['present', 'late'] }, checkedInAt: { $gte: since } }), Certificate.countDocuments({ collegeId: cid, issuedAt: { $gte: since } }),
      AIUsageLog.countDocuments({ collegeId: cid, createdAt: { $gte: since }, status: { $in: ['success', 'error'] } }), AuditLog.countDocuments({ collegeId: cid, createdAt: { $gte: since } }),
      User.countDocuments({ collegeId: cid, lastLoginAt: { $gte: since } }),
    ]),
  ]);
  const byRole: Record<string, Record<string, number>> = {};
  for (const r of roles) { (byRole[r._id.role] ??= {})[r._id.status] = r.n; }
  const [events, regs, checkIns, certs, ai, audit, activeUsers] = activity;
  return {
    college: { id: String(cid), name: college.name, code: college.code, type: college.type, status: college.status, statusReason: college.statusReason ?? null, city: college.address?.city ?? null, state: college.address?.state ?? null, website: college.website ?? null, emailDomain: college.emailDomain ?? null, createdAt: college.createdAt, reviewedAt: college.reviewedAt ?? null, admin: college.adminUserId ? { name: college.adminUserId.name, email: college.adminUserId.email, status: college.adminUserId.status } : null },
    config: await getTenantConfig(id), usage,
    people: { total: roles.reduce((a, r) => a + r.n, 0), byRole },
    activityLast30Days: { eventsCreated: events, registrations: regs, checkIns, certificatesIssued: certs, aiRequests: ai, auditEntries: audit, usersSignedIn: activeUsers },
  };
}

export const configureTenant = updateTenantConfig;

export async function onboardTenant(
  auth: AuthContext,
  input: { college: Record<string, any>; admin: { name: string; email: string; password?: string }; activate?: boolean; config?: ConfigPatch },
  req: Request,
) {
  const invite = !input.admin.password;
  const password = input.admin.password ?? `${crypto.randomBytes(18).toString('base64url')}aA1!`;
  const { college, admin } = await applyForCollege({ college: input.college, admin: { ...input.admin, password } }, req);
  let status = college.status as string;
  if (input.activate !== false) { const approved = await reviewCollege(auth, college.id, 'approve', undefined, req); status = approved.status; }
  let config = null;
  if (input.config) config = await updateTenantConfig(auth, college.id, input.config, req);
  if (invite && status === 'active') await sendPasswordSetupEmail(admin, 'invite');
  await recordAudit({ req, collegeId: college.id, action: 'tenant.onboard', entityType: 'College', entityId: college.id, metadata: { name: college.name, code: college.code, activated: status === 'active', invited: invite, configured: !!input.config } });
  return { id: college.id, name: college.name, code: college.code, status, adminId: admin.id, invited: invite, config };
}

/** Platform-wide operational picture from application data: counts only, never any tenant's content. */
export async function platformOverview() {
  const now = Date.now(), d1 = new Date(now - DAY), d7 = new Date(now - 7 * DAY);
  const [colleges, users, events, a1, a7, audit24, ai24, msgs24, notif24, tenantRows] = await Promise.all([
    College.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    User.aggregate([{ $group: { _id: { role: '$role', status: '$status' }, n: { $sum: 1 } } }]),
    Event.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    Promise.all([Event.countDocuments({ createdAt: { $gte: d1 } }), Registration.countDocuments({ registeredAt: { $gte: d1 } }), AttendanceRecord.countDocuments({ status: { $in: ['present', 'late'] }, checkedInAt: { $gte: d1 } }), Certificate.countDocuments({ issuedAt: { $gte: d1 } }), User.countDocuments({ createdAt: { $gte: d1 } }), User.countDocuments({ lastLoginAt: { $gte: d1 } })]),
    Promise.all([Event.countDocuments({ createdAt: { $gte: d7 } }), Registration.countDocuments({ registeredAt: { $gte: d7 } }), AttendanceRecord.countDocuments({ status: { $in: ['present', 'late'] }, checkedInAt: { $gte: d7 } }), Certificate.countDocuments({ issuedAt: { $gte: d7 } }), User.countDocuments({ createdAt: { $gte: d7 } }), User.countDocuments({ lastLoginAt: { $gte: d7 } })]),
    AuditLog.aggregate([{ $match: { createdAt: { $gte: d1 } } }, { $group: { _id: '$outcome', n: { $sum: 1 } } }]),
    AIUsageLog.aggregate([{ $match: { createdAt: { $gte: d1 } } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    Message.countDocuments({ createdAt: { $gte: d1 }, deletedAt: null, kind: { $in: ['text', 'announcement'] } }),
    Notification.countDocuments({ createdAt: { $gte: d1 } }),
    TenantConfig.find({ $or: [{ 'limits.maxUsers': { $ne: null } }, { 'limits.maxEvents': { $ne: null } }, { 'limits.maxCertificates': { $ne: null } }, { 'limits.maxAiRequestsPerMonth': { $ne: null } }] }).limit(300).select('collegeId').lean(),
  ]);
  const usage = await batchUsage(tenantRows.map((t) => t.collegeId as any));
  const states = tenantRows.map((t) => usage(t.collegeId).worstState);
  const keyed = (rows: any[]) => Object.fromEntries(rows.map((r) => [r._id, r.n]));
  const byRole: Record<string, number> = {}; let totalUsers = 0, inactive = 0;
  for (const r of users) { byRole[r._id.role] = (byRole[r._id.role] ?? 0) + r.n; totalUsers += r.n; if (r._id.status !== 'active') inactive += r.n; }
  const win = (a: number[]) => ({ eventsCreated: a[0], registrations: a[1], checkIns: a[2], certificatesIssued: a[3], newUsers: a[4], usersSignedIn: a[5] });
  const c = keyed(colleges);
  return {
    generatedAt: new Date().toISOString(),
    tenants: { total: Object.values(c).reduce((a: number, b: any) => a + b, 0), byStatus: c, pendingApplications: c.pending ?? 0, withLimitsConfigured: tenantRows.length, atOrOverLimit: states.filter((s) => s === 'reached' || s === 'over').length, nearLimit: states.filter((s) => s === 'warning').length },
    users: { total: totalUsers, byRole, notActive: inactive },
    events: { byStatus: keyed(events) },
    last24Hours: { ...win(a1), aiRequests: keyed(ai24), chatMessages: msgs24, notifications: notif24, auditByOutcome: keyed(audit24) },
    last7Days: win(a7),
  };
}
