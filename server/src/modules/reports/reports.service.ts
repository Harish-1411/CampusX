import type { Request } from 'express';
import { ANALYTICS_SECTIONS, PERMISSIONS, can, type AnalyticsReportType, type AnalyticsSection } from '@campusx/shared';
import { env } from '../../config/env';
import { College, AuditLog } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { toCsv } from '../../utils/csv';
import { scopeFilter } from '../../utils/tenant';
import { recordAudit } from '../audit/audit.service';
import { attendanceByEvent } from '../analytics/attendance.metrics';
import { eventRows, getSection, prepare, type AnalyticsQuery } from '../analytics/analytics.service';
import { buildAuditFilter } from '../audit/audit.service';
import { getTenantUsage } from '../tenants/tenant.usage';
import { directoryRows } from '../platform/platform.service';

type Cell = string | number | boolean | null | undefined;
export interface Report { filename: string; headers: string[]; rows: Cell[][]; truncated: boolean; description: string }

const cap = () => env.EXPORT_MAX_ROWS;
const num = (v: number | null | undefined) => (v === null || v === undefined ? '' : v);
const TREND: Record<string, { section: AnalyticsSection; cols: [string, string][] }> = {
  events_trend: { section: 'events', cols: [['created', 'Events created'], ['published', 'Events published'], ['completed', 'Events completed'], ['cancelled', 'Events cancelled'], ['registrations', 'Registrations made'], ['confirmed', 'Of which confirmed now']] },
  attendance_trend: { section: 'attendance', cols: [['checkIns', 'Check-ins'], ['late', 'Late check-ins']] },
  students_trend: { section: 'students', cols: [['activeStudents', 'Active students'], ['registrations', 'Registrations'], ['newStudents', 'New students']] },
  certificates_trend: { section: 'certificates', cols: [['issued', 'Issued'], ['revoked', 'Revoked']] },
  gamification_trend: { section: 'gamification', cols: [['points', 'Points awarded'], ['badges', 'Badges awarded'], ['participants', 'Students awarded']] },
  ai_trend: { section: 'ai', cols: [['requests', 'AI requests'], ['tokens', 'Tokens'], ['errors', 'Errors']] },
  communications_trend: { section: 'communications', cols: [['notifications', 'Notifications'], ['messages', 'Chat messages']] },
};

const stamp = (q: { from?: string; to?: string }, p: { range: { fromDay: string; toDay: string } }) => `${p.range.fromDay}_to_${p.range.toDay}`;

/** Builds a report from the SAME functions the dashboards use, so an export always equals what the screen shows for the same filters. */
export async function buildReport(auth: AuthContext, type: AnalyticsReportType, q: AnalyticsQuery & { status?: string; search?: string }): Promise<Report> {
  const isPlatform = auth.role === 'super_admin';
  if (type === 'tenant_directory') {
    if (!can(auth.role, PERMISSIONS.TENANT_MANAGE)) throw Errors.forbidden();
    const { rows, total } = await directoryRows({ status: q.status, search: q.search }, cap());
    return { filename: 'tenant-directory', description: 'Tenant directory', headers: ['College', 'Code', 'Status', 'City', 'People', 'People limit', 'Events', 'Events limit', 'Certificates', 'Certificates limit', 'AI requests this month', 'AI limit', 'Registered on'], rows: rows.map((r) => [r.name, r.code, r.status, r.city, r.users, num(r.limits.maxUsers), r.events, num(r.limits.maxEvents), r.certificates, num(r.limits.maxCertificates), r.aiRequests, num(r.limits.maxAiRequestsPerMonth), r.createdAt]), truncated: total > rows.length };
  }
  if (type === 'tenant_usage') {
    if (!can(auth.role, PERMISSIONS.TENANT_USAGE_VIEW) && !can(auth.role, PERMISSIONS.TENANT_MANAGE)) throw Errors.forbidden();
    let ids: string[];
    if (!isPlatform) { if (!auth.collegeId) throw Errors.forbidden(); ids = [auth.collegeId]; }
    else if (q.collegeId) ids = [q.collegeId];
    else ids = (await College.find({ status: { $in: ['active', 'suspended'] } }).sort({ name: 1 }).limit(Math.min(cap(), 1000)).select('_id').lean()).map((c) => String(c._id));
    const rows: Cell[][] = [];
    for (const id of ids) {
      const u = await getTenantUsage(id);
      for (const l of u.limits) rows.push([u.college.name, u.college.code, u.period, l.label, l.used, num(l.limit), l.percent ?? '', l.state, 'enforced']);
      for (const i of u.info) rows.push([u.college.name, u.college.code, u.period, i.label, i.used, '', '', 'informational', 'not limited']);
    }
    return { filename: 'tenant-usage', description: 'Tenant usage versus limits', headers: ['College', 'Code', 'Period (UTC month)', 'Resource', 'Used', 'Limit', 'Percent of limit', 'State', 'Enforcement'], rows: rows.slice(0, cap()), truncated: rows.length > cap() };
  }
  if (type === 'audit_log') {
    if (!can(auth.role, PERMISSIONS.AUDIT_READ_ALL) && !can(auth.role, PERMISSIONS.AUDIT_READ_COLLEGE)) throw Errors.forbidden();
    const filter = buildAuditFilter(auth, q as any);
    const items = await AuditLog.find(filter).sort({ createdAt: -1 }).limit(cap() + 1).select('createdAt actorRole actorEmail collegeId action entityType entityId outcome').lean();
    // Metadata is deliberately NOT exported: it can contain personal details and is not needed to review who did what.
    return { filename: 'audit-log', description: 'Audit log', headers: ['When (UTC)', 'Actor role', 'Actor e-mail', 'Tenant id', 'Action', 'Entity type', 'Entity id', 'Outcome'], rows: items.slice(0, cap()).map((e: any) => [new Date(e.createdAt).toISOString(), e.actorRole, e.actorEmail, e.collegeId ? String(e.collegeId) : 'platform', e.action, e.entityType, e.entityId, e.outcome]), truncated: items.length > cap() };
  }

  // Every remaining type is an analytics report: same permission as the dashboards (students, organizers and judges have none).
  if (!can(auth.role, PERMISSIONS.ANALYTICS_COLLEGE) && !can(auth.role, PERMISSIONS.ANALYTICS_PLATFORM)) throw Errors.forbidden();
  const p = await prepare(auth, q);
  const label = stamp(q, p as any);
  if (type === 'events_table') {
    const { items, total } = await eventRows(p.scope, p.range, 0, cap());
    return { filename: `events_${label}`, description: 'Events held in the period', headers: ['Event', 'Category', 'Status', 'Starts (UTC)', 'Department', 'Capacity', 'Confirmed', 'Waitlisted', 'Utilization %', 'Checked in', 'Attendance %', 'Certificates valid', 'Certificates revoked'], rows: items.map((e) => [e.title, e.category, e.status, new Date(e.startAt).toISOString(), e.department, num(e.capacity), e.confirmed, e.waitlisted, num(e.utilizationPercent), e.checkedIn, num(e.attendanceRate), e.certificatesValid, e.certificatesRevoked]), truncated: total > items.length };
  }
  if (type === 'attendance_by_event') {
    const { items, total } = await attendanceByEvent(p.scope, p.range, { skip: 0, limit: cap() });
    return { filename: `attendance-by-event_${label}`, description: 'Attendance per event', headers: ['Event', 'Category', 'Status', 'Starts (UTC)', 'Ended', 'Registered', 'Checked in', 'Late', 'Excused', 'Absent', 'Attendance %'], rows: items.map((e: any) => [e.title, e.category, e.status, new Date(e.startAt).toISOString(), e.ended, e.registered, e.checkedIn, e.late, e.excused, num(e.absent), num(e.attendanceRate)]), truncated: total > items.length };
  }
  const def = TREND[type];
  if (!def || !(ANALYTICS_SECTIONS as readonly string[]).includes(def.section)) throw Errors.badRequest('Unknown report type');
  const sec: any = await getSection(auth, def.section, q);
  if (!sec.available) throw Errors.badRequest(sec.reason ?? 'This report is not available with the chosen filters');
  return { filename: `${type.replace('_trend', '')}-trend_${label}`, description: `${def.section} trend`, headers: [`Period start (${sec.granularity}, UTC)`, ...def.cols.map(([, l]) => l)], rows: sec.trend.slice(0, cap()).map((r: any) => [r.bucket, ...def.cols.map(([k]) => r[k] ?? 0)]), truncated: sec.trend.length > cap() };
}

export async function exportReport(auth: AuthContext, type: AnalyticsReportType, q: any, req: Request) {
  let report: Report;
  try { report = await buildReport(auth, type, q); }
  catch (err) {
    await recordAudit({ req, action: 'report.export', outcome: (err as any)?.status === 403 ? 'denied' : 'failure', entityType: 'Report', entityId: type, metadata: { type } });
    throw err;
  }
  await recordAudit({
    req, action: 'report.export', entityType: 'Report', entityId: type,
    metadata: { type, rows: report.rows.length, truncated: report.truncated, filters: { from: q.from, to: q.to, collegeId: q.collegeId, departmentId: q.departmentId, eventId: q.eventId, category: q.category, status: q.status, search: q.search } },
  });
  return { csv: toCsv(report.headers, report.rows), filename: `${report.filename}.csv`, rows: report.rows.length, truncated: report.truncated };
}
