import mongoose from 'mongoose';
import { POINT_RULE_CATALOG } from '@campusx/shared';
import { Achievement, User } from '../../models';
import type { AuthContext } from '../../types/auth';
import { buildMeta } from '../../utils/response';
import { toSkip } from '../../utils/pagination';
import { escapeRegex } from '../../utils/validation';
import { requireTenant } from '../../utils/tenant';
import { awardView } from './profile.service';

/** College-wide award history (admins). Always filtered to the caller's college through the students' current college. */
export async function awardHistory(auth: AuthContext, q: { page: number; limit: number; kind?: 'points' | 'badge'; ruleKey?: string; eventId?: string; userId?: string; q?: string; from?: Date; to?: Date }) {
  const collegeId = requireTenant(auth);
  const memberIds = await User.find({ collegeId, role: 'student', ...(q.q ? { name: { $regex: escapeRegex(q.q), $options: 'i' } } : {}) }).select('_id').lean();
  const filter: Record<string, any> = { userId: { $in: memberIds.map((m) => m._id) } };
  if (q.userId) filter.userId = memberIds.some((m) => String(m._id) === q.userId) ? new mongoose.Types.ObjectId(q.userId) : { $in: [] };
  if (q.kind) filter.kind = q.kind;
  if (q.ruleKey) filter.ruleKey = q.ruleKey;
  if (q.eventId) filter.eventId = new mongoose.Types.ObjectId(q.eventId);
  if (q.from || q.to) filter.awardedAt = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) };
  const [rows, total] = await Promise.all([
    Achievement.find(filter).sort({ awardedAt: -1, _id: -1 }).skip(toSkip(q)).limit(q.limit).populate('userId', 'name rollNumber'),
    Achievement.countDocuments(filter),
  ]);
  return { items: rows.map((a: any) => ({ ...awardView(a), student: a.userId ? { id: String(a.userId._id), name: a.userId.name, rollNumber: a.userId.rollNumber ?? null } : null })), meta: buildMeta(q.page, q.limit, total) };
}

export async function gamificationReport(auth: AuthContext) {
  const collegeId = requireTenant(auth);
  const memberIds = (await User.find({ collegeId, role: 'student' }).select('_id').lean()).map((m) => m._id);
  const base = { userId: { $in: memberIds } };
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [totals, byRule, badges, daily] = await Promise.all([
    Achievement.aggregate([{ $match: { ...base, kind: 'points' } }, { $group: { _id: null, points: { $sum: '$points' }, awards: { $sum: 1 }, students: { $addToSet: '$userId' } } }]),
    Achievement.aggregate([{ $match: { ...base, kind: 'points' } }, { $group: { _id: '$ruleKey', awards: { $sum: 1 }, points: { $sum: '$points' } } }, { $sort: { points: -1 } }]),
    Achievement.aggregate([{ $match: { ...base, kind: 'badge' } }, { $group: { _id: '$badge', name: { $first: '$title' }, awarded: { $sum: 1 } } }, { $sort: { awarded: -1 } }]),
    Achievement.aggregate([{ $match: { ...base, kind: 'points', awardedAt: { $gte: since } } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$awardedAt', timezone: 'UTC' } }, points: { $sum: '$points' } } }, { $sort: { _id: 1 } }]),
  ]);
  const t = totals[0];
  return {
    totals: { pointsAwarded: t?.points ?? 0, awards: t?.awards ?? 0, activeStudents: t?.students?.length ?? 0, students: memberIds.length, badgesAwarded: badges.reduce((s, b) => s + b.awarded, 0) },
    byRule: byRule.map((r) => ({ ruleKey: r._id, label: (POINT_RULE_CATALOG as any)[r._id]?.label ?? r._id ?? 'Other', awards: r.awards, points: r.points })),
    badges: badges.map((b) => ({ key: b._id, name: b.name, awarded: b.awarded })),
    last30Days: daily.map((d) => ({ date: d._id, points: d.points })),
  };
}
