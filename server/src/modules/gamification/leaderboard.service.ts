import mongoose from 'mongoose';
import { ANONYMOUS_NAME, type LeaderboardPeriod } from '@campusx/shared';
import { Achievement, College, Department, Event, Registration } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { buildMeta } from '../../utils/response';
import { canManage } from '../events/manage';

const oid = (v: unknown) => new mongoose.Types.ObjectId(String(v));

export interface BoardQuery { period: LeaderboardPeriod; month?: string; eventId?: string; collegeId?: string; page: number; limit: number }

/** Calendar month in UTC: "2026-11" -> [2026-11-01, 2026-12-01). Defaults to the current month. */
export function monthRange(month?: string): { start: Date; end: Date; label: string } {
  const now = new Date();
  const [y, m] = month ? month.split('-').map(Number) : [now.getUTCFullYear(), now.getUTCMonth() + 1];
  const start = new Date(Date.UTC(y!, m! - 1, 1));
  return { start, end: new Date(Date.UTC(y!, m!, 1)), label: `${y}-${String(m).padStart(2, '0')}` };
}

/**
 * Ranking pipeline. Points are summed from the verified award ledger, only active students are listed, and ranks are
 * standard competition ranks (1, 2, 2, 4): equal totals share a rank. Within one rank the order is deterministic:
 * the student who reached the total EARLIER (their most recent award is older) comes first, then by id.
 */
function pipeline(match: Record<string, unknown>, memberMatch: Record<string, unknown>): any[] {
  return [
    { $match: { kind: 'points', points: { $gt: 0 }, ...match } },
    { $group: { _id: '$userId', points: { $sum: '$points' }, reachedAt: { $max: '$awardedAt' }, awards: { $sum: 1 } } },
    { $match: { points: { $gt: 0 } } },
    { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'u' } },
    { $unwind: '$u' },
    { $match: { 'u.status': 'active', 'u.role': 'student', ...memberMatch } },
    { $setWindowFields: { sortBy: { points: -1 }, output: { rank: { $rank: {} } } } },
  ];
}

async function resolveScope(auth: AuthContext, q: BoardQuery) {
  if (q.period === 'event') {
    if (!q.eventId) throw Errors.badRequest('eventId is required for an event leaderboard');
    if (!mongoose.isValidObjectId(q.eventId)) throw Errors.notFound('Event not found');
    const event = await Event.findById(q.eventId).select('title collegeId createdBy organizerIds status');
    if (!event) throw Errors.notFound('Event not found');
    let allowed = auth.role === 'super_admin' || canManage(auth, event);
    if (!allowed && auth.role === 'student') allowed = !!(await Registration.exists({ eventId: event._id, userId: auth.userId, status: 'confirmed' }));
    if (!allowed) throw Errors.notFound('Event not found'); // never reveal that another college's event exists
    return { match: { eventId: event._id }, member: {}, label: event.title, collegeId: null as string | null, event };
  }
  let collegeId = auth.collegeId;
  if (auth.role === 'super_admin') {
    if (!q.collegeId) throw Errors.badRequest('Choose a college (collegeId) to view its leaderboard');
    collegeId = q.collegeId;
  }
  if (!collegeId) return { match: {}, member: { 'u.collegeId': null, _never: true }, label: 'No college', collegeId: null, event: null, none: true };
  const range = q.period === 'monthly' ? monthRange(q.month) : null;
  return {
    match: range ? { awardedAt: { $gte: range.start, $lt: range.end } } : {}, member: { 'u.collegeId': oid(collegeId) },
    label: range ? range.label : 'All time', collegeId, event: null, none: false,
  };
}

export async function leaderboard(auth: AuthContext, q: BoardQuery) {
  const scope: any = await resolveScope(auth, q);
  const empty = { entries: [] as any[], me: null as any, meta: buildMeta(q.page, q.limit, 0), period: q.period, label: scope.label, privacyNote: 'Students can hide their name from other students in their achievement settings.' };
  if (scope.none) return empty;

  const [res] = await Achievement.aggregate([
    ...pipeline(scope.match, scope.member),
    { $sort: { rank: 1, reachedAt: 1, _id: 1 } },
    { $facet: { rows: [{ $skip: (q.page - 1) * q.limit }, { $limit: q.limit }], total: [{ $count: 'n' }], me: [{ $match: { _id: oid(auth.userId) } }] } },
  ]);
  const total = res?.total?.[0]?.n ?? 0;
  const rows: any[] = res?.rows ?? [];
  const meRow = res?.me?.[0] ?? null;

  const staffViewer = auth.role !== 'student';
  const ids = [...new Set([...rows, ...(meRow ? [meRow] : [])].flatMap((r) => [r.u.departmentId, r.u.collegeId]).filter(Boolean).map(String))];
  const [depts, colleges] = await Promise.all([
    Department.find({ _id: { $in: ids } }).select('name').lean(),
    College.find({ _id: { $in: ids } }).select('name').lean(),
  ]);
  const nameOf = new Map([...depts, ...colleges].map((x) => [String(x._id), x.name]));

  /** Privacy: a student who chose "anonymous" is shown to other students without name, avatar, department or college. Staff always see names (flagged). */
  const present = (r: any) => {
    const self = String(r._id) === auth.userId;
    const hidden = r.u.leaderboardVisibility === 'anonymous';
    const reveal = self || !hidden || staffViewer;
    return {
      rank: r.rank, points: r.points, awards: r.awards, isMe: self, anonymous: hidden,
      name: reveal ? r.u.name : ANONYMOUS_NAME,
      department: reveal && r.u.departmentId ? nameOf.get(String(r.u.departmentId)) ?? null : null,
      ...(q.period === 'event' ? { college: reveal && r.u.collegeId ? nameOf.get(String(r.u.collegeId)) ?? null : null } : {}),
      userId: reveal && staffViewer ? String(r._id) : undefined,
    };
  };
  return {
    entries: rows.map(present), me: meRow ? present(meRow) : null, meta: buildMeta(q.page, q.limit, total), period: q.period, label: scope.label,
    privacyNote: empty.privacyNote,
  };
}

/** Rank of one student in their college's all-time leaderboard (null when they have no points yet). */
export async function myRank(userId: string, collegeId: string | unknown): Promise<{ rank: number; of: number } | null> {
  const [res] = await Achievement.aggregate([
    ...pipeline({}, { 'u.collegeId': oid(collegeId) }),
    { $facet: { me: [{ $match: { _id: oid(userId) } }], total: [{ $count: 'n' }] } },
  ]);
  const me = res?.me?.[0];
  return me ? { rank: me.rank, of: res.total[0]?.n ?? 1 } : null;
}
