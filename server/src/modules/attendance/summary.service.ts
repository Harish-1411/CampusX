import mongoose from 'mongoose';
import { computeWindows, percent, sessionEnded, stateOfRecord, type RosterFilter } from '@campusx/shared';
import { AttendanceRecord, College, Department, EventSession, QrCredential, Registration, Team, User } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { loadManaged } from '../events/events.service';
import { settingsOf, formatPassCode } from './qr.service';
import { sessionView, sessionsOf } from './sessions.service';

const oid = (v: unknown) => new mongoose.Types.ObjectId(String(v));
const ATTENDED = ['present', 'late'];

export interface RosterQuery { sessionId?: string; state?: RosterFilter; search?: string; collegeId?: string; departmentId?: string; page?: number; limit?: number }

/** Is the "missing check-in means absent" rule in force for the selected scope? */
export function isFinalized(sessions: any[], sessionId?: string, now = new Date()) {
  const scope = sessionId ? sessions.filter((s) => s.id === sessionId) : sessions;
  return scope.length > 0 && scope.every((s) => sessionEnded(s, now));
}

async function searchUserIds(search: string) {
  const safe = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(safe, 'i');
  const ids = (await User.find({ $or: [{ name: re }, { email: re }, { rollNumber: re }] }).select('_id').limit(500)).map((u) => u._id);
  const code = safe.replace(/[\s-]/g, '').toUpperCase();
  return { ids, code: /^[A-Z2-9]{8}$/.test(code) ? code : null };
}

/** Per-registrant attendance facts, computed in the database. The base of the roster, the summary and every report. */
async function basePipeline(event: any, q: { sessionId?: string; collegeId?: string; departmentId?: string; search?: string }, finalized: boolean) {
  const match: Record<string, unknown> = { eventId: event._id, status: 'confirmed' };
  if (q.collegeId) match.participantCollegeId = q.collegeId === 'none' ? null : oid(q.collegeId);
  if (q.search) {
    const { ids, code } = await searchUserIds(q.search);
    const byCode = code ? (await QrCredential.find({ eventId: event._id, passCode: code }).select('userId')).map((c) => c.userId) : [];
    match.userId = { $in: [...ids, ...byCode] };
  }
  const recMatch: Record<string, unknown> = { eventId: event._id };
  if (q.sessionId) recMatch.sessionId = oid(q.sessionId);
  const attended = { $filter: { input: '$recs', as: 'r', cond: { $in: ['$$r.status', ATTENDED] } } };
  const stages: any[] = [
    { $match: match },
    { $lookup: { from: 'attendancerecords', localField: 'userId', foreignField: 'userId', pipeline: [{ $match: recMatch }], as: 'recs' } },
    { $lookup: { from: 'users', localField: 'userId', foreignField: '_id', pipeline: [{ $project: { name: 1, email: 1, rollNumber: 1, avatarUrl: 1, departmentId: 1 } }], as: 'u' } },
    { $unwind: '$u' },
  ];
  if (q.departmentId) stages.push({ $match: { 'u.departmentId': q.departmentId === 'none' ? null : oid(q.departmentId) } });
  stages.push(
    {
      $addFields: {
        sessionsAttended: { $size: attended },
        openCount: { $size: { $filter: { input: attended, as: 'r', cond: { $ne: [{ $type: '$$r.checkedOutAt' }, 'date'] } } } },
        lateAny: { $gt: [{ $size: { $filter: { input: '$recs', as: 'r', cond: { $and: [{ $in: ['$$r.status', ATTENDED] }, { $eq: ['$$r.isLate', true] }] } } } }, 0] },
        manualAny: { $gt: [{ $size: { $filter: { input: '$recs', as: 'r', cond: { $eq: ['$$r.manuallyUpdated', true] } } } }, 0] },
        absentExplicit: { $gt: [{ $size: { $filter: { input: '$recs', as: 'r', cond: { $eq: ['$$r.status', 'absent'] } } } }, 0] },
        excusedAny: { $gt: [{ $size: { $filter: { input: '$recs', as: 'r', cond: { $eq: ['$$r.status', 'excused'] } } } }, 0] },
        firstIn: { $min: { $map: { input: attended, as: 'r', in: '$$r.checkedInAt' } } },
        lastOut: { $max: { $map: { input: attended, as: 'r', in: '$$r.checkedOutAt' } } },
      },
    },
    {
      $addFields: {
        state: {
          $switch: {
            branches: [
              { case: { $gt: ['$sessionsAttended', 0] }, then: { $cond: [{ $gt: ['$openCount', 0] }, 'checked_in', 'checked_out'] } },
              { case: '$absentExplicit', then: 'absent' },
              { case: '$excusedAny', then: 'excused' },
            ],
            default: finalized ? 'absent' : 'pending',
          },
        },
      },
    },
  );
  return stages;
}

const stateStage = (f?: RosterFilter) => {
  if (!f) return [];
  if (f === 'late') return [{ $match: { lateAny: true } }];
  if (f === 'manual') return [{ $match: { manualAny: true } }];
  return [{ $match: { state: f } }];
};

async function decorate(rows: any[]) {
  const collegeIds = [...new Set(rows.map((r) => r.participantCollegeId).filter(Boolean).map(String))];
  const deptIds = [...new Set(rows.map((r) => r.u?.departmentId).filter(Boolean).map(String))];
  const [colleges, depts, creds, teams] = await Promise.all([
    College.find({ _id: { $in: collegeIds } }).select('name'),
    Department.find({ _id: { $in: deptIds } }).select('name'),
    QrCredential.find({ registrationId: { $in: rows.map((r) => r._id) } }).select('registrationId passCode status'),
    Team.find({ _id: { $in: rows.map((r) => r.teamId).filter(Boolean) } }).select('name'),
  ]);
  const cn = new Map(colleges.map((c) => [c.id, c.name])), dn = new Map(depts.map((d) => [d.id, d.name]));
  const cr = new Map(creds.map((c) => [String(c.registrationId), c])), tn = new Map(teams.map((t) => [t.id, t.name]));
  return rows.map((r) => ({
    registrationId: String(r._id), userId: String(r.userId), name: r.u.name, email: r.u.email, rollNumber: r.u.rollNumber ?? null, avatarUrl: r.u.avatarUrl ?? null,
    college: r.participantCollegeId ? cn.get(String(r.participantCollegeId)) ?? null : null, collegeId: r.participantCollegeId ? String(r.participantCollegeId) : null,
    department: r.u.departmentId ? dn.get(String(r.u.departmentId)) ?? null : null, departmentId: r.u.departmentId ? String(r.u.departmentId) : null,
    team: r.teamId ? tn.get(String(r.teamId)) ?? null : null,
    state: r.state, isLate: r.lateAny, manuallyUpdated: r.manualAny, sessionsAttended: r.sessionsAttended,
    firstCheckInAt: r.firstIn ?? null, lastCheckOutAt: r.lastOut ?? null,
    pass: cr.get(String(r._id)) ? { status: cr.get(String(r._id))!.status, passCode: formatPassCode(cr.get(String(r._id))!.passCode), id: cr.get(String(r._id))!.id } : null,
  }));
}

async function scopeSessions(event: any, auth: AuthContext, sessionId?: string) {
  const sessions = (await sessionsOf(event, auth.userId)).map((s) => sessionView(s, settingsOf(event)));
  if (sessionId && !sessions.some((s) => s.id === sessionId)) throw Errors.notFound('Session not found');
  return sessions;
}

export async function getRoster(auth: AuthContext, eventId: string, q: RosterQuery) {
  const event = await loadManaged(auth, eventId);
  const sessions = await scopeSessions(event, auth, q.sessionId);
  const page = q.page ?? 1, limit = q.limit ?? 25;
  const stages = [...(await basePipeline(event, q, isFinalized(sessions, q.sessionId))), ...stateStage(q.state)];
  const [res] = await Registration.aggregate([
    ...stages,
    { $sort: { 'u.name': 1, _id: 1 } },
    { $facet: { items: [{ $skip: (page - 1) * limit }, { $limit: limit }], total: [{ $count: 'n' }] } },
  ]);
  return { items: await decorate(res.items), total: res.total[0]?.n ?? 0, page, limit, sessionId: q.sessionId ?? null };
}

/** Whole-roster rows for exports (hard-capped so one request cannot exhaust memory). */
export const EXPORT_CAP = 50_000;
export async function rosterRows(auth: AuthContext, event: any, q: RosterQuery) {
  const sessions = await scopeSessions(event, auth, q.sessionId);
  const stages = [...(await basePipeline(event, q, isFinalized(sessions, q.sessionId))), ...stateStage(q.state), { $sort: { 'u.name': 1, _id: 1 } }, { $limit: EXPORT_CAP }];
  return { rows: await decorate(await Registration.aggregate(stages)), sessions };
}

// ---------------------------------------------------------------------------
// Live summary
// ---------------------------------------------------------------------------
export async function getSummary(auth: AuthContext, eventId: string, q: { sessionId?: string; tz?: string }) {
  const event = await loadManaged(auth, eventId);
  const sessions = await scopeSessions(event, auth, q.sessionId);
  const finalized = isFinalized(sessions, q.sessionId);
  const base = await basePipeline(event, { sessionId: q.sessionId }, finalized);

  const [agg] = await Registration.aggregate([
    ...base,
    {
      $facet: {
        totals: [{ $group: { _id: null, registered: { $sum: 1 }, checkedIn: { $sum: { $cond: [{ $gt: ['$sessionsAttended', 0] }, 1, 0] } }, checkedOut: { $sum: { $cond: [{ $eq: ['$state', 'checked_out'] }, 1, 0] } }, inside: { $sum: { $cond: [{ $eq: ['$state', 'checked_in'] }, 1, 0] } }, pending: { $sum: { $cond: [{ $eq: ['$state', 'pending'] }, 1, 0] } }, late: { $sum: { $cond: ['$lateAny', 1, 0] } }, absent: { $sum: { $cond: [{ $eq: ['$state', 'absent'] }, 1, 0] } }, excused: { $sum: { $cond: [{ $eq: ['$state', 'excused'] }, 1, 0] } }, manual: { $sum: { $cond: ['$manualAny', 1, 0] } }, sessionVisits: { $sum: '$sessionsAttended' } } }],
        byCollege: [{ $group: { _id: '$participantCollegeId', registered: { $sum: 1 }, attended: { $sum: { $cond: [{ $gt: ['$sessionsAttended', 0] }, 1, 0] } }, late: { $sum: { $cond: ['$lateAny', 1, 0] } } } }],
        byDepartment: [{ $group: { _id: '$u.departmentId', registered: { $sum: 1 }, attended: { $sum: { $cond: [{ $gt: ['$sessionsAttended', 0] }, 1, 0] } }, late: { $sum: { $cond: ['$lateAny', 1, 0] } } } }],
      },
    },
  ]);
  const t = agg.totals[0] ?? { registered: 0, checkedIn: 0, checkedOut: 0, inside: 0, pending: 0, late: 0, absent: 0, excused: 0, manual: 0, sessionVisits: 0 };

  const [colleges, depts] = await Promise.all([
    College.find({ _id: { $in: agg.byCollege.map((c: any) => c._id).filter(Boolean) } }).select('name'),
    Department.find({ _id: { $in: agg.byDepartment.map((c: any) => c._id).filter(Boolean) } }).select('name'),
  ]);
  const cn = new Map(colleges.map((c) => [c.id, c.name])), dn = new Map(depts.map((d) => [d.id, d.name]));
  const rowOf = (name: string, r: any) => ({ id: r._id ? String(r._id) : null, name, registered: r.registered, attended: r.attended, late: r.late, percentage: percent(r.attended, r.registered) });
  const byCollege = agg.byCollege.map((r: any) => rowOf(r._id ? cn.get(String(r._id)) ?? 'Unknown college' : 'Independent / not specified', r)).sort((a: any, b: any) => b.registered - a.registered);
  const byDepartment = agg.byDepartment.map((r: any) => rowOf(r._id ? dn.get(String(r._id)) ?? 'Unknown department' : 'No department', r)).sort((a: any, b: any) => b.registered - a.registered);

  // Per-session figures (always across all sessions so the table is complete).
  const perSession = await AttendanceRecord.aggregate([
    { $match: { eventId: event._id } },
    { $group: { _id: '$sessionId', checkedIn: { $sum: { $cond: [{ $in: ['$status', ATTENDED] }, 1, 0] } }, checkedOut: { $sum: { $cond: [{ $and: [{ $in: ['$status', ATTENDED] }, { $eq: [{ $type: '$checkedOutAt' }, 'date'] }] }, 1, 0] } }, late: { $sum: { $cond: [{ $and: [{ $in: ['$status', ATTENDED] }, '$isLate'] }, 1, 0] } }, excused: { $sum: { $cond: [{ $eq: ['$status', 'excused'] }, 1, 0] } } } },
  ]);
  const ps = new Map(perSession.map((r) => [String(r._id), r]));
  const allSessions = q.sessionId ? await scopeSessions(event, auth) : sessions;
  const registeredTotal = await Registration.countDocuments({ eventId: event._id, status: 'confirmed' });
  const sessionRows = allSessions.map((s) => {
    const r = ps.get(s.id) ?? { checkedIn: 0, checkedOut: 0, late: 0, excused: 0 };
    const ended = sessionEnded(s);
    const missing = Math.max(0, registeredTotal - r.checkedIn - r.excused);
    return { id: s.id, title: s.title, dayNumber: s.dayNumber, startAt: s.startAt, endAt: s.endAt, phase: s.phase, registered: registeredTotal, checkedIn: r.checkedIn, checkedOut: r.checkedOut, late: r.late, absent: ended ? missing : 0, pending: ended ? 0 : missing, percentage: percent(r.checkedIn, registeredTotal) };
  });

  // Live chart: cumulative-friendly buckets of check-ins and check-outs.
  const span = +event.endAt - +event.startAt;
  const binMin = span > 2 * 86_400_000 ? 60 : 15;
  const sessionFilter = q.sessionId ? { sessionId: oid(q.sessionId) } : {};
  const bucket = (field: string) => [
    { $match: { eventId: event._id, status: { $in: ATTENDED }, [field]: { $type: 'date' }, ...sessionFilter } },
    { $group: { _id: { $dateTrunc: { date: `$${field}`, unit: 'minute', binSize: binMin } }, n: { $sum: 1 } } },
  ];
  const [ins, outs] = await Promise.all([AttendanceRecord.aggregate(bucket('checkedInAt')), AttendanceRecord.aggregate(bucket('checkedOutAt'))]);
  const tl = new Map<number, { t: string; checkIns: number; checkOuts: number }>();
  for (const r of ins) tl.set(+r._id, { t: r._id.toISOString(), checkIns: r.n, checkOuts: 0 });
  for (const r of outs) { const cur = tl.get(+r._id) ?? { t: r._id.toISOString(), checkIns: 0, checkOuts: 0 }; cur.checkOuts = r.n; tl.set(+r._id, cur); }
  const timeline = [...tl.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);

  // Recent activity.
  const recent = await AttendanceRecord.find({ eventId: event._id, status: { $in: ATTENDED }, ...sessionFilter }).sort({ updatedAt: -1 }).limit(15).populate('userId', 'name rollNumber').populate('sessionId', 'title');
  const recentActivity = recent.map((r: any) => ({
    id: r.id, name: r.userId?.name ?? 'Unknown', rollNumber: r.userId?.rollNumber ?? null, session: r.sessionId?.title ?? '', state: stateOfRecord(r),
    at: r.checkedOutAt && +r.checkedOutAt >= +(r.checkedInAt ?? 0) ? r.checkedOutAt : r.checkedInAt, isLate: !!r.isLate, method: r.checkedOutAt ? r.checkOutMethod : r.method, manuallyUpdated: !!r.manuallyUpdated,
  }));

  const sessionCount = allSessions.length || 1;
  return {
    eventId: event.id, status: event.status, finalized, sessionId: q.sessionId ?? null, generatedAt: new Date(),
    totals: { registered: t.registered, checkedIn: t.checkedIn, checkedOut: t.checkedOut, currentlyInside: t.inside, pending: t.pending, late: t.late, absent: t.absent, excused: t.excused, manuallyUpdated: t.manual, percentage: percent(t.checkedIn, t.registered), sessionParticipationPercentage: percent(t.sessionVisits, t.registered * (q.sessionId ? 1 : sessionCount)) },
    sessions: sessionRows, byCollege, byDepartment, timeline, binMinutes: binMin, recentActivity,
  };
}

// ---------------------------------------------------------------------------
// History by date, attendee detail
// ---------------------------------------------------------------------------
const validTz = (tz?: string) => { if (!tz) return 'UTC'; try { new Intl.DateTimeFormat('en', { timeZone: tz }); return tz; } catch { return 'UTC'; } };

export async function getHistory(auth: AuthContext, eventId: string, q: { date?: string; tz?: string; page?: number; limit?: number; sessionId?: string }) {
  const event = await loadManaged(auth, eventId);
  const tz = validTz(q.tz);
  const dayExpr = (f: string) => ({ $dateToString: { format: '%Y-%m-%d', date: `$${f}`, timezone: tz } });
  const sessionFilter = q.sessionId && mongoose.isValidObjectId(q.sessionId) ? { sessionId: oid(q.sessionId) } : {};
  if (!q.date) {
    const mk = (f: string) => AttendanceRecord.aggregate([
      { $match: { eventId: event._id, status: { $in: ATTENDED }, [f]: { $type: 'date' }, ...sessionFilter } },
      { $group: { _id: dayExpr(f), n: { $sum: 1 }, late: { $sum: { $cond: [{ $and: [{ $eq: [f, 'checkedInAt'] }, '$isLate'] }, 1, 0] } }, sessions: { $addToSet: '$sessionId' } } },
    ]);
    const [ins, outs] = await Promise.all([mk('checkedInAt'), mk('checkedOutAt')]);
    const days = new Map<string, { date: string; checkIns: number; checkOuts: number; late: number; sessions: Set<string> }>();
    const get = (d: string) => days.get(d) ?? (days.set(d, { date: d, checkIns: 0, checkOuts: 0, late: 0, sessions: new Set() }), days.get(d)!);
    for (const r of ins) { const x = get(r._id); x.checkIns = r.n; x.late = r.late; r.sessions.forEach((s: any) => x.sessions.add(String(s))); }
    for (const r of outs) { const x = get(r._id); x.checkOuts = r.n; r.sessions.forEach((s: any) => x.sessions.add(String(s))); }
    return { days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)).map((d) => ({ date: d.date, checkIns: d.checkIns, checkOuts: d.checkOuts, late: d.late, sessions: d.sessions.size })), tz };
  }
  const page = q.page ?? 1, limit = q.limit ?? 25;
  const [res] = await AttendanceRecord.aggregate([
    { $match: { eventId: event._id, checkedInAt: { $type: 'date' }, ...sessionFilter } },
    { $match: { $expr: { $eq: [dayExpr('checkedInAt'), q.date] } } },
    { $sort: { checkedInAt: -1 } },
    { $facet: { items: [{ $skip: (page - 1) * limit }, { $limit: limit }], total: [{ $count: 'n' }] } },
  ]);
  const users = await User.find({ _id: { $in: res.items.map((r: any) => r.userId) } }).select('name rollNumber');
  const sess = await EventSession.find({ _id: { $in: res.items.map((r: any) => r.sessionId) } }).select('title');
  const un = new Map(users.map((u) => [u.id, u])), sn = new Map(sess.map((s) => [s.id, s.title]));
  return {
    tz, date: q.date, total: res.total[0]?.n ?? 0, page, limit,
    items: res.items.map((r: any) => ({ id: String(r._id), name: un.get(String(r.userId))?.name ?? 'Unknown', rollNumber: un.get(String(r.userId))?.rollNumber ?? null, session: sn.get(String(r.sessionId)) ?? '', state: stateOfRecord(r), checkedInAt: r.checkedInAt, checkedOutAt: r.checkedOutAt ?? null, isLate: !!r.isLate, method: r.method, manuallyUpdated: !!r.manuallyUpdated })),
  };
}

export async function getAttendeeDetail(auth: AuthContext, eventId: string, registrationId: string) {
  const event = await loadManaged(auth, eventId);
  if (!mongoose.isValidObjectId(registrationId)) throw Errors.notFound();
  const reg = await Registration.findOne({ _id: registrationId, eventId: event._id });
  if (!reg) throw Errors.notFound('Registration not found');
  const [user, cred, records, sessions] = await Promise.all([
    User.findById(reg.userId).populate('collegeId', 'name').populate('departmentId', 'name').select('name email rollNumber avatarUrl collegeId departmentId'),
    QrCredential.findOne({ eventId: event._id, registrationId: reg._id }),
    AttendanceRecord.find({ eventId: event._id, userId: reg.userId }).populate('corrections.by', 'name'),
    sessionsOf(event, auth.userId),
  ]);
  const byS = new Map(records.map((r) => [String(r.sessionId), r]));
  const cfg = settingsOf(event);
  const rows = sessions.map((s) => {
    const v = sessionView(s, cfg); const r = byS.get(s.id);
    const state = r ? stateOfRecord(r) : sessionEnded(s) ? 'absent' : 'pending';
    return {
      session: { id: v.id, title: v.title, startAt: v.startAt, endAt: v.endAt, phase: v.phase },
      attendanceId: r?.id ?? null, state, status: r?.status ?? null, checkedInAt: r?.checkedInAt ?? null, checkedOutAt: r?.checkedOutAt ?? null, isLate: !!r?.isLate, lateByMinutes: r?.lateByMinutes ?? 0,
      method: r?.method ?? null, manuallyUpdated: !!r?.manuallyUpdated,
      corrections: (r?.corrections ?? []).map((c: any) => ({ at: c.at, by: c.by?.name ?? 'Unknown', reason: c.reason, action: c.action, changes: c.changes })),
    };
  });
  const held = sessions.filter((s) => +s.startAt <= Date.now() || s.status === 'closed').length;
  const attended = rows.filter((r) => r.status === 'present' || r.status === 'late').length;
  return {
    registration: { id: reg.id, status: reg.status, registeredAt: (reg as any).createdAt },
    student: { name: user?.name, email: user?.email, rollNumber: user?.rollNumber ?? null, college: (user as any)?.collegeId?.name ?? null, department: (user as any)?.departmentId?.name ?? null, avatarUrl: user?.avatarUrl ?? null },
    pass: cred ? { id: cred.id, status: cred.status, passCode: formatPassCode(cred.passCode), version: cred.version, expiresAt: cred.expiresAt, revokeReason: cred.revokeReason ?? null, lastScannedAt: cred.lastScannedAt ?? null } : null,
    sessions: rows, attended, held, percentage: percent(attended, held),
  };
}

// ---------------------------------------------------------------------------
// Student portal: strictly the caller's own data
// ---------------------------------------------------------------------------
export async function myAttendance(auth: AuthContext) {
  const regs = await Registration.find({ userId: auth.userId, status: 'confirmed' }).sort({ createdAt: -1 }).limit(100).populate({ path: 'eventId', select: 'title slug startAt endAt status venue attendance collegeId' });
  const live = regs.filter((r: any) => r.eventId && !['cancelled', 'rejected', 'draft'].includes(r.eventId.status));
  const eventIds = live.map((r: any) => r.eventId._id);
  const [sessions, records, creds] = await Promise.all([
    EventSession.find({ eventId: { $in: eventIds } }).sort({ startAt: 1 }),
    AttendanceRecord.find({ userId: auth.userId, eventId: { $in: eventIds } }),
    QrCredential.find({ userId: auth.userId, eventId: { $in: eventIds } }),
  ]);
  const now = new Date();
  let held = 0, attendedAll = 0;
  const items = live.map((r: any) => {
    const ev = r.eventId;
    const cfg = settingsOf(ev);
    const own = sessions.filter((s) => String(s.eventId) === ev.id);
    const list = own.length ? own : [{ id: null, _virtual: true, title: 'Event attendance', startAt: ev.startAt, endAt: ev.endAt, status: 'scheduled', dayNumber: 1 } as any];
    const rows = list.map((s: any) => {
      const rec = s.id ? records.find((x) => String(x.sessionId) === s.id) : records.find((x) => String(x.eventId) === ev.id);
      const state = rec ? stateOfRecord(rec) : sessionEnded(s, now) ? 'absent' : 'pending';
      const w = computeWindows(s, cfg);
      return { sessionId: s.id, title: s.title, dayNumber: s.dayNumber ?? 1, startAt: s.startAt, endAt: s.endAt, state, checkedInAt: rec?.checkedInAt ?? null, checkedOutAt: rec?.checkedOutAt ?? null, isLate: !!rec?.isLate, checkInOpensAt: w.checkInOpensAt, countsAsHeld: +new Date(s.startAt) <= +now || s.status === 'closed' };
    });
    const h = rows.filter((x) => x.countsAsHeld).length;
    const a = rows.filter((x) => x.state === 'checked_in' || x.state === 'checked_out').length;
    held += h; attendedAll += a;
    const cred = creds.find((c) => String(c.eventId) === ev.id);
    return {
      registrationId: r.id,
      event: { id: ev.id, title: ev.title, slug: ev.slug, startAt: ev.startAt, endAt: ev.endAt, status: ev.status, venueName: ev.venue?.name ?? null },
      pass: cred ? { status: cred.status, passCode: formatPassCode(cred.passCode), expiresAt: cred.expiresAt } : null,
      qrEnabled: cfg.enabled !== false && ['published', 'registration_open', 'ongoing'].includes(ev.status),
      sessions: rows, sessionsHeld: h, sessionsAttended: a, percentage: percent(a, h),
    };
  });
  return { items, overall: { events: items.length, sessionsHeld: held, sessionsAttended: attendedAll, percentage: percent(attendedAll, held) } };
}
