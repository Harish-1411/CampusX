import mongoose from 'mongoose';
import { ANALYTICS_SECTIONS, rate, type AnalyticsSection, type Granularity } from '@campusx/shared';
import { AIUsageLog, AttendanceRecord, Achievement, Certificate, College, Event, EventSession, Registration, User } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { buildMeta } from '../../utils/response';
import { scopeFilter } from '../../utils/tenant';
import { assertFeature } from '../tenants/tenant.limits';
import { aiAvailable, aiTotals, aiTrend } from './ai.metrics';
import { attendanceByEvent, attendanceTotals, attendanceTrend } from './attendance.metrics';
import { memo } from './cache';
import { certificateTotals, certificateTrend } from './certificates.metrics';
import { commsAvailable, commsTotals, commsTrend } from './comms.metrics';
import { eventTotals, eventTrend } from './events.metrics';
import { gamificationTotals, gamificationTrend } from './gamification.metrics';
import { autoGranularity, bucketExpr, buildBuckets, fillSeries, inRange, previousRange, resolveRange, type Range } from './range';
import { collegeFilter, eventMatch, resolveScope, type Scope, type ScopeQuery } from './scope';
import { studentTotals, studentTrend, studentsByDepartment } from './students.metrics';
import { Department } from '../../models';

export interface AnalyticsQuery extends ScopeQuery { from?: string; to?: string; compare?: boolean; granularity?: Granularity }

const dayRange = (r: Range) => ({ from: r.fromDay, to: r.toDay, days: r.days });
const oid = (v: unknown) => new mongoose.Types.ObjectId(String(v));

function describeScope(s: Scope) {
  return { level: s.collegeId ? 'college' : 'platform', collegeId: s.collegeId ? String(s.collegeId) : null, departmentId: s.departmentId ? String(s.departmentId) : null, eventId: s.eventId ? String(s.eventId) : null, category: s.category };
}

interface Prepared { scope: Scope; range: Range; previous: Range | null; granularity: Granularity; buckets: string[] }
export async function prepare(auth: AuthContext, q: AnalyticsQuery): Promise<Prepared> {
  const scope = await resolveScope(auth, q);
  const range = resolveRange(q);
  const granularity = q.granularity ?? autoGranularity(range.days);
  return { scope, range, previous: q.compare ? previousRange(range) : null, granularity, buckets: buildBuckets(range, granularity) };
}

type Totals = Record<string, any>;
interface Section { totals: (s: Scope, r: Range) => Promise<Totals>; trend: (s: Scope, r: Range, g: Granularity, b: string[]) => Promise<any[]>; available?: (s: Scope) => { ok: boolean; reason?: string } }

const unavailable = (what: string) => ({ ok: false, reason: `${what} is not recorded per event, department or category, so it cannot be filtered that way. Remove that filter to see it.` });
const SECTIONS: Record<AnalyticsSection, Section> = {
  events: { totals: eventTotals, trend: eventTrend },
  attendance: { totals: (s, r) => attendanceTotals(s, r), trend: attendanceTrend },
  students: { totals: studentTotals, trend: studentTrend },
  certificates: { totals: certificateTotals, trend: certificateTrend },
  gamification: { totals: gamificationTotals, trend: gamificationTrend },
  ai: { totals: aiTotals, trend: aiTrend, available: (s) => (aiAvailable(s) ? { ok: true } : unavailable('AI usage')) },
  communications: { totals: (s, r) => commsTotals(s, r), trend: commsTrend },
};

export async function getSection(auth: AuthContext, section: AnalyticsSection, q: AnalyticsQuery) {
  const p = await prepare(auth, q);
  const def = SECTIONS[section];
  const base = { section, range: dayRange(p.range), previousRange: p.previous ? dayRange(p.previous) : null, granularity: p.granularity, scope: describeScope(p.scope), generatedAt: new Date().toISOString() };
  const avail = def.available?.(p.scope) ?? { ok: true };
  if (!avail.ok) return { ...base, available: false as const, reason: avail.reason, totals: null, previousTotals: null, trend: [], extra: null };
  const key = JSON.stringify(['section', section, p.scope.key, p.range.fromDay, p.range.toDay, p.granularity, !!p.previous]);
  return memo(key, async () => {
    const [totals, previousTotals, trend, extra] = await Promise.all([
      def.totals(p.scope, p.range),
      p.previous ? def.totals(p.scope, p.previous) : Promise.resolve(null),
      def.trend(p.scope, p.range, p.granularity, p.buckets),
      section === 'students' ? studentsByDepartment(p.scope, p.range) : section === 'attendance' ? attendanceByEvent(p.scope, p.range, { skip: 0, limit: 30 }).then((r) => ({ events: r.items.slice().reverse(), totalEvents: r.total })) : Promise.resolve(null),
    ]);
    return { ...base, available: true as const, totals, previousTotals, trend, extra };
  });
}

// ---------------------------------------------------------------------------
// Headline summary (one card per key metric, with the comparison period)
// ---------------------------------------------------------------------------
type CardKind = 'count' | 'percent' | 'decimal';
interface CardDef { key: string; label: string; section: AnalyticsSection; kind: CardKind; pick: (t: any) => number | null; help: string }
const CARDS: CardDef[] = [
  { key: 'events_created', label: 'Events created', section: 'events', kind: 'count', pick: (t) => t.created, help: 'Events whose record was created in the period.' },
  { key: 'events_published', label: 'Events published', section: 'events', kind: 'count', pick: (t) => t.published, help: 'Events that were published in the period (counted once each).' },
  { key: 'events_completed', label: 'Events completed', section: 'events', kind: 'count', pick: (t) => t.completed, help: 'Events marked completed in the period.' },
  { key: 'events_cancelled', label: 'Events cancelled', section: 'events', kind: 'count', pick: (t) => t.cancelled, help: 'Events cancelled in the period.' },
  { key: 'registrations', label: 'Registrations', section: 'events', kind: 'count', pick: (t) => t.registrations.total, help: 'Registrations made in the period, whatever their status now.' },
  { key: 'capacity_utilization', label: 'Capacity utilization', section: 'events', kind: 'percent', pick: (t) => t.capacity.utilizationPercent, help: 'Confirmed seats ÷ seat capacity, over events held in the period that have a capacity.' },
  { key: 'attendance_rate', label: 'Attendance rate', section: 'attendance', kind: 'percent', pick: (t) => t.attendanceRate, help: 'Attended ÷ (registered − excused), over events that have ended.' },
  { key: 'checked_in', label: 'Checked in', section: 'attendance', kind: 'count', pick: (t) => t.checkedIn, help: 'Distinct students who checked in to events held in the period.' },
  { key: 'late', label: 'Late arrivals', section: 'attendance', kind: 'count', pick: (t) => t.late, help: 'Students who were late at least once.' },
  { key: 'absent', label: 'Absent', section: 'attendance', kind: 'count', pick: (t) => t.absent, help: 'Registered students of ended events with no check-in and no excuse.' },
  { key: 'active_participants', label: 'Active participants', section: 'students', kind: 'count', pick: (t) => t.activeParticipants, help: 'Distinct students who registered or checked in during the period.' },
  { key: 'new_students', label: 'New students', section: 'students', kind: 'count', pick: (t) => t.newStudents, help: 'Student accounts created in the period.' },
  { key: 'certificates_issued', label: 'Certificates issued', section: 'certificates', kind: 'count', pick: (t) => t.issued, help: 'Certificates issued in the period (a reissue counts as a new issue).' },
  { key: 'certificates_revoked', label: 'Certificates revoked', section: 'certificates', kind: 'count', pick: (t) => t.revoked, help: 'Certificates revoked in the period.' },
  { key: 'points_awarded', label: 'Points awarded', section: 'gamification', kind: 'count', pick: (t) => t.pointsAwarded, help: 'Points awarded in the period.' },
  { key: 'badges_awarded', label: 'Badges awarded', section: 'gamification', kind: 'count', pick: (t) => t.badgesAwarded, help: 'Badges earned in the period.' },
  { key: 'ai_requests', label: 'AI requests', section: 'ai', kind: 'count', pick: (t) => t.requests, help: 'AI provider calls (successful or failed) in the period.' },
  { key: 'notifications_sent', label: 'Notifications sent', section: 'communications', kind: 'count', pick: (t) => t.notifications.sent, help: 'In-app notifications created in the period (the last 180 days are retained).' },
  { key: 'chat_messages', label: 'Chat messages', section: 'communications', kind: 'count', pick: (t) => t.chat.messages, help: 'Messages people wrote in the period. Their text is never read.' },
];

export function compareValues(current: number | null, previous: number | null, kind: CardKind) {
  const change = current !== null && previous !== null ? Math.round((current - previous) * 10) / 10 : null;
  const changePercent = kind !== 'percent' && current !== null && previous !== null && previous > 0 ? Math.round(((current - previous) / previous) * 1000) / 10 : null;
  return { change, changePercent };
}

export async function getSummary(auth: AuthContext, q: AnalyticsQuery) {
  const p = await prepare(auth, q);
  const key = JSON.stringify(['summary', p.scope.key, p.range.fromDay, p.range.toDay, !!p.previous]);
  return memo(key, async () => {
    const needed = [...new Set(CARDS.map((c) => c.section))].filter((s) => (SECTIONS[s].available?.(p.scope) ?? { ok: true }).ok);
    const cur: Record<string, Totals> = {}, prev: Record<string, Totals> = {};
    await Promise.all(needed.map(async (s) => {
      cur[s] = await SECTIONS[s].totals(p.scope, p.range);
      if (p.previous) prev[s] = await SECTIONS[s].totals(p.scope, p.previous);
    }));
    const cards = CARDS.map((c) => {
      const ok = !!cur[c.section];
      if (!ok) return { key: c.key, label: c.label, section: c.section, kind: c.kind, help: c.help, available: false, value: null, previous: null, change: null, changePercent: null };
      const value = c.pick(cur[c.section]), previous = p.previous ? c.pick(prev[c.section]) : null;
      return { key: c.key, label: c.label, section: c.section, kind: c.kind, help: c.help, available: true, value, previous, ...compareValues(value, previous, c.kind) };
    });
    return { range: dayRange(p.range), previousRange: p.previous ? dayRange(p.previous) : null, scope: describeScope(p.scope), generatedAt: new Date().toISOString(), cards };
  });
}

// ---------------------------------------------------------------------------
// Per-event table & drill-down
// ---------------------------------------------------------------------------
export async function getEventTable(auth: AuthContext, q: AnalyticsQuery & { page: number; limit: number }) {
  const p = await prepare(auth, q);
  const { items, total } = await eventRows(p.scope, p.range, (q.page - 1) * q.limit, q.limit);
  return { items, meta: buildMeta(q.page, q.limit, total), range: dayRange(p.range), scope: describeScope(p.scope) };
}

/** Events held (starting) in the range with their headline numbers. Shared by the dashboard table and the CSV export. */
export async function eventRows(scope: Scope, range: Range, skip: number, limit: number) {
  const m = { ...eventMatch(scope), startAt: inRange(range) };
  const [events, total] = await Promise.all([
    Event.find(m).sort({ startAt: -1, _id: 1 }).skip(skip).limit(limit).select('title category status startAt capacity confirmedCount waitlistCount departmentId collegeId').lean(),
    Event.countDocuments(m),
  ]);
  const ids = events.map((e) => e._id);
  const [att, certs, depts] = await Promise.all([
    attendanceByEventIds(ids), Certificate.aggregate([{ $match: { eventId: { $in: ids } } }, { $group: { _id: '$eventId', valid: { $sum: { $cond: [{ $eq: ['$status', 'valid'] }, 1, 0] } }, revoked: { $sum: { $cond: [{ $eq: ['$status', 'revoked'] }, 1, 0] } } } }]),
    Department.find({ _id: { $in: events.map((e) => e.departmentId).filter(Boolean) } }).select('name').lean(),
  ]);
  const a = new Map(att.map((r) => [String(r.eventId), r])), c = new Map(certs.map((r) => [String(r._id), r])), d = new Map(depts.map((x) => [String(x._id), x.name]));
  const items = events.map((e) => {
    const x = a.get(String(e._id)), cert = c.get(String(e._id));
    return {
      eventId: String(e._id), title: e.title, category: e.category, status: e.status, startAt: e.startAt, department: e.departmentId ? d.get(String(e.departmentId)) ?? null : null,
      capacity: e.capacity ?? null, confirmed: e.confirmedCount, waitlisted: e.waitlistCount, utilizationPercent: e.capacity ? rate(Math.min(e.confirmedCount, e.capacity), e.capacity) : null,
      checkedIn: x?.checkedIn ?? 0, attendanceRate: x?.attendanceRate ?? null, certificatesValid: cert?.valid ?? 0, certificatesRevoked: cert?.revoked ?? 0,
    };
  });
  return { items, total };
}

async function attendanceByEventIds(ids: unknown[]) {
  if (!ids.length) return [];
  const now = new Date();
  const rows = await AttendanceRecord.aggregate([
    { $match: { eventId: { $in: ids }, status: { $in: ['present', 'late'] } } },
    { $group: { _id: { e: '$eventId', u: '$userId' } } }, { $group: { _id: '$_id.e', checkedIn: { $sum: 1 } } },
  ]);
  const events = await Event.find({ _id: { $in: ids } }).select('endAt confirmedCount').lean();
  const regs = await Registration.aggregate([{ $match: { eventId: { $in: ids }, status: 'confirmed' } }, { $group: { _id: '$eventId', n: { $sum: 1 } } }]);
  const reg = new Map(regs.map((r) => [String(r._id), r.n as number])), chk = new Map(rows.map((r) => [String(r._id), r.checkedIn as number]));
  return events.map((e) => ({ eventId: e._id, checkedIn: chk.get(String(e._id)) ?? 0, attendanceRate: e.endAt < now ? rate(chk.get(String(e._id)) ?? 0, reg.get(String(e._id)) ?? 0) : null }));
}

/** Everything the dashboard shows about ONE event: counts only, never who the people are. */
export async function getEventDrilldown(auth: AuthContext, id: string) {
  if (!mongoose.isValidObjectId(id)) throw Errors.notFound();
  const event = await Event.findOne(scopeFilter(auth, { _id: id })).select('title category status startAt endAt capacity confirmedCount waitlistCount collegeId departmentId attendance').lean();
  if (!event) throw Errors.notFound();
  const eid = event._id;
  const [regs, sessions, perSession, attendees, certs, points, badges, regTrend, checkTrend, dept, college] = await Promise.all([
    Registration.aggregate([{ $match: { eventId: eid } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    EventSession.find({ eventId: eid }).sort({ startAt: 1 }).select('title startAt endAt status dayNumber').lean(),
    AttendanceRecord.aggregate([{ $match: { eventId: eid } }, { $group: { _id: '$sessionId', checkedIn: { $sum: { $cond: [{ $in: ['$status', ['present', 'late']] }, 1, 0] } }, late: { $sum: { $cond: [{ $and: [{ $in: ['$status', ['present', 'late']] }, { $eq: ['$isLate', true] }] }, 1, 0] } }, checkedOut: { $sum: { $cond: [{ $eq: [{ $type: '$checkedOutAt' }, 'date'] }, 1, 0] } }, excused: { $sum: { $cond: [{ $eq: ['$status', 'excused'] }, 1, 0] } } } }]),
    AttendanceRecord.aggregate([{ $match: { eventId: eid, status: { $in: ['present', 'late'] } } }, { $group: { _id: '$userId', late: { $max: { $cond: ['$isLate', 1, 0] } } } }, { $group: { _id: null, attended: { $sum: 1 }, late: { $sum: '$late' } } }]),
    Certificate.aggregate([{ $match: { eventId: eid } }, { $group: { _id: { s: '$status', t: '$type' }, n: { $sum: 1 } } }]),
    Achievement.aggregate([{ $match: { eventId: eid, kind: 'points' } }, { $group: { _id: null, points: { $sum: '$points' }, awards: { $sum: 1 } } }]),
    Achievement.countDocuments({ eventId: eid, kind: 'badge' }),
    Registration.aggregate([{ $match: { eventId: eid } }, { $group: { _id: bucketExpr('registeredAt', 'day'), registrations: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    AttendanceRecord.aggregate([{ $match: { eventId: eid, status: { $in: ['present', 'late'] }, checkedInAt: { $type: 'date' } } }, { $group: { _id: bucketExpr('checkedInAt', 'day'), checkIns: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    event.departmentId ? Department.findById(event.departmentId).select('name').lean() : null,
    College.findById(event.collegeId).select('name code').lean(),
  ]);
  const regBy = Object.fromEntries(regs.map((r) => [r._id, r.n])) as Record<string, number>;
  const registered = regBy.confirmed ?? 0;
  const att = attendees[0] ?? { attended: 0, late: 0 };
  const ended = event.endAt < new Date();
  const ps = new Map(perSession.map((r) => [String(r._id), r]));
  const certStatus = (s: string) => certs.filter((c) => c._id.s === s).reduce((a, c) => a + c.n, 0);
  return {
    event: { id: String(eid), title: event.title, category: event.category, status: event.status, startAt: event.startAt, endAt: event.endAt, department: (dept as any)?.name ?? null, college: auth.role === 'super_admin' ? (college as any)?.name ?? null : undefined },
    registrations: { confirmed: registered, waitlisted: regBy.waitlisted ?? 0, cancelled: regBy.cancelled ?? 0, rejected: regBy.rejected ?? 0, total: Object.values(regBy).reduce((a, b) => a + b, 0) },
    capacity: { seats: event.capacity ?? null, taken: event.capacity ? Math.min(event.confirmedCount, event.capacity) : event.confirmedCount, utilizationPercent: event.capacity ? rate(Math.min(event.confirmedCount, event.capacity), event.capacity) : null },
    attendance: { enabled: event.attendance?.enabled !== false, ended, registered, checkedIn: att.attended, late: att.late, absent: ended ? Math.max(0, registered - att.attended) : null, attendanceRate: ended ? rate(att.attended, registered) : null,
      sessions: sessions.map((s) => { const r = ps.get(String(s._id)); return { id: String(s._id), title: s.title, dayNumber: s.dayNumber ?? null, startAt: s.startAt, checkedIn: r?.checkedIn ?? 0, late: r?.late ?? 0, checkedOut: r?.checkedOut ?? 0, excused: r?.excused ?? 0, checkInRate: rate(r?.checkedIn ?? 0, registered) }; }) },
    certificates: { valid: certStatus('valid'), revoked: certStatus('revoked'), byType: Object.entries(certs.filter((c) => c._id.s === 'valid').reduce((a: Record<string, number>, c) => ((a[c._id.t] = (a[c._id.t] ?? 0) + c.n), a), {})).map(([key, count]) => ({ key, count })) },
    gamification: { pointsAwarded: points[0]?.points ?? 0, pointAwards: points[0]?.awards ?? 0, badgesAwarded: badges },
    trends: { registrations: regTrend.map((r) => ({ day: r._id as string, registrations: r.registrations as number })), checkIns: checkTrend.map((r) => ({ day: r._id as string, checkIns: r.checkIns as number })) },
    generatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Platform: comparison of colleges (aggregate counts only)
// ---------------------------------------------------------------------------
export async function getCollegeBreakdown(q: { from?: string; to?: string; page: number; limit: number; search?: string }) {
  const range = resolveRange(q);
  const filter: Record<string, unknown> = { status: 'active' };
  if (q.search) filter.$or = [{ name: new RegExp(q.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }, { code: new RegExp(q.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }];
  const [colleges, total] = await Promise.all([
    College.find(filter).sort({ name: 1 }).collation({ locale: 'en', strength: 2 }).skip((q.page - 1) * q.limit).limit(q.limit).select('name code').lean(),
    College.countDocuments(filter),
  ]);
  const ids = colleges.map((c) => c._id);
  const by = async (rows: Promise<any[]>) => new Map((await rows).map((r) => [String(r._id), r.n as number]));
  const [events, regs, checkIns, certs, ai, students] = await Promise.all([
    by(Event.aggregate([{ $match: { collegeId: { $in: ids }, createdAt: inRange(range) } }, { $group: { _id: '$collegeId', n: { $sum: 1 } } }])),
    by(Registration.aggregate([{ $match: { collegeId: { $in: ids }, registeredAt: inRange(range) } }, { $group: { _id: '$collegeId', n: { $sum: 1 } } }])),
    by(AttendanceRecord.aggregate([{ $match: { collegeId: { $in: ids }, status: { $in: ['present', 'late'] }, checkedInAt: inRange(range) } }, { $group: { _id: '$collegeId', n: { $sum: 1 } } }])),
    by(Certificate.aggregate([{ $match: { collegeId: { $in: ids }, issuedAt: inRange(range) } }, { $group: { _id: '$collegeId', n: { $sum: 1 } } }])),
    by(AIUsageLog.aggregate([{ $match: { collegeId: { $in: ids }, createdAt: inRange(range), status: { $in: ['success', 'error'] } } }, { $group: { _id: '$collegeId', n: { $sum: 1 } } }])),
    by(User.aggregate([{ $match: { collegeId: { $in: ids }, role: 'student', status: 'active' } }, { $group: { _id: '$collegeId', n: { $sum: 1 } } }])),
  ]);
  const items = colleges.map((c) => { const k = String(c._id); return { collegeId: k, name: c.name, code: c.code, students: students.get(k) ?? 0, eventsCreated: events.get(k) ?? 0, registrations: regs.get(k) ?? 0, checkIns: checkIns.get(k) ?? 0, certificatesIssued: certs.get(k) ?? 0, aiRequests: ai.get(k) ?? 0 }; });
  return { items, meta: buildMeta(q.page, q.limit, total), range: dayRange(range) };
}

// ---------------------------------------------------------------------------
// Student: strictly the caller's own data
// ---------------------------------------------------------------------------
export async function getMyAnalytics(auth: AuthContext, q: { from?: string; to?: string; granularity?: Granularity }) {
  await assertFeature(auth.collegeId, 'studentAnalytics');
  const range = resolveRange(q);
  const g = q.granularity ?? autoGranularity(range.days);
  const buckets = buildBuckets(range, g);
  const me = oid(auth.userId);
  const now = new Date();
  const [regs, regTrend, checkTrend, attendedEvents, ended, pointsAgg, badgeCount, pointTrend, certs, ai, user] = await Promise.all([
    Registration.aggregate([{ $match: { userId: me, registeredAt: inRange(range) } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    Registration.aggregate([{ $match: { userId: me, registeredAt: inRange(range) } }, { $group: { _id: bucketExpr('registeredAt', g), registrations: { $sum: 1 } } }]),
    AttendanceRecord.aggregate([{ $match: { userId: me, status: { $in: ['present', 'late'] }, checkedInAt: inRange(range) } }, { $group: { _id: bucketExpr('checkedInAt', g), checkIns: { $sum: 1 } } }]),
    AttendanceRecord.aggregate([{ $match: { userId: me, status: { $in: ['present', 'late'] }, checkedInAt: inRange(range) } }, { $group: { _id: '$eventId' } }, { $count: 'n' }]),
    // Attendance rate: events I confirmed, which ended inside the range, and whether I checked in to them.
    Registration.aggregate([
      { $match: { userId: me, status: 'confirmed' } },
      { $lookup: { from: 'events', localField: 'eventId', foreignField: '_id', pipeline: [{ $match: { endAt: { $gte: range.from, $lt: new Date(Math.min(+range.to, +now)) }, status: { $nin: ['cancelled', 'draft', 'rejected'] } } }, { $project: { _id: 1 } }], as: 'ev' } },
      { $match: { 'ev.0': { $exists: true } } },
      { $lookup: { from: 'attendancerecords', let: { e: '$eventId' }, pipeline: [{ $match: { userId: me, status: { $in: ['present', 'late'] }, $expr: { $eq: ['$eventId', '$$e'] } } }, { $limit: 1 }], as: 'att' } },
      { $group: { _id: null, ended: { $sum: 1 }, attended: { $sum: { $cond: [{ $gt: [{ $size: '$att' }, 0] }, 1, 0] } } } },
    ]),
    Achievement.aggregate([{ $match: { userId: me, kind: 'points', awardedAt: inRange(range) } }, { $group: { _id: null, points: { $sum: '$points' } } }]),
    Achievement.countDocuments({ userId: me, kind: 'badge', awardedAt: inRange(range) }),
    Achievement.aggregate([{ $match: { userId: me, kind: 'points', awardedAt: inRange(range) } }, { $group: { _id: bucketExpr('awardedAt', g), points: { $sum: '$points' } } }]),
    Certificate.aggregate([{ $match: { userId: me } }, { $group: { _id: null, validTotal: { $sum: { $cond: [{ $eq: ['$status', 'valid'] }, 1, 0] } }, issuedInRange: { $sum: { $cond: [{ $and: [{ $gte: ['$issuedAt', range.from] }, { $lt: ['$issuedAt', range.to] }] }, 1, 0] } } } }]),
    AIUsageLog.countDocuments({ userId: me, createdAt: inRange(range), status: { $in: ['success', 'error'] } }),
    User.findById(me).select('points').lean(),
  ]);
  const byStatus = Object.fromEntries(regs.map((r) => [r._id, r.n])) as Record<string, number>;
  const a = fillSeries(buckets, regTrend, ['registrations'] as const), b = fillSeries(buckets, checkTrend, ['checkIns'] as const), c = fillSeries(buckets, pointTrend, ['points'] as const);
  const e = ended[0] ?? { ended: 0, attended: 0 };
  return {
    range: dayRange(range), granularity: g, generatedAt: new Date().toISOString(),
    totals: {
      registrations: Object.values(byStatus).reduce((x, y) => x + y, 0), confirmed: byStatus.confirmed ?? 0, waitlisted: byStatus.waitlisted ?? 0, cancelled: byStatus.cancelled ?? 0,
      eventsAttended: attendedEvents[0]?.n ?? 0, eventsEnded: e.ended, attendanceRate: rate(e.attended, e.ended),
      pointsEarned: pointsAgg[0]?.points ?? 0, pointsTotal: user?.points ?? 0, badgesEarned: badgeCount,
      certificatesIssued: certs[0]?.issuedInRange ?? 0, certificatesValid: certs[0]?.validTotal ?? 0, aiRequests: ai,
    },
    trend: a.map((row, i) => ({ ...row, checkIns: b[i]!.checkIns, points: c[i]!.points })),
  };
}

export { ANALYTICS_SECTIONS };
