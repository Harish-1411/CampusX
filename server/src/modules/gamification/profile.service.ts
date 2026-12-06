import mongoose from 'mongoose';
import { describeCriteria, type BadgeCriteria, type LeaderboardVisibility } from '@campusx/shared';
import { Achievement, BadgeDefinition, User } from '../../models';
import type { AuthContext } from '../../types/auth';
import { buildMeta } from '../../utils/response';
import { toSkip } from '../../utils/pagination';
import { metricValue } from './award.service';
import { effectiveRules, ensureDefaultBadges } from './rules.service';
import { myRank } from './leaderboard.service';


export const awardView = (a: any) => ({
  id: a.id, kind: a.kind, title: a.title, points: a.points ?? 0, ruleKey: a.ruleKey ?? null, badge: a.badge ?? null,
  reason: a.reason ?? null, eventId: a.eventId ? String(a.eventId) : null, awardedAt: a.awardedAt,
});

/** The signed-in student's achievement profile: totals, badges earned, progress towards the rest, and how points are calculated. */
export async function myProfile(auth: AuthContext) {
  const user = await User.findById(auth.userId).select('points leaderboardVisibility collegeId');
  const collegeId = user?.collegeId ?? null;
  const [totals] = await Achievement.aggregate([{ $match: { userId: new mongoose.Types.ObjectId(auth.userId), kind: 'points' } }, { $group: { _id: null, points: { $sum: '$points' }, awards: { $sum: 1 } } }]);
  const month = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const [monthly] = await Achievement.aggregate([{ $match: { userId: new mongoose.Types.ObjectId(auth.userId), kind: 'points', awardedAt: { $gte: month } } }, { $group: { _id: null, points: { $sum: '$points' } } }]);

  let badges: any[] = [], progress: any[] = [];
  if (collegeId) {
    await ensureDefaultBadges(collegeId);
    const defs = await BadgeDefinition.find({ collegeId, active: true }).sort({ createdAt: 1, key: 1 });
    const earnedRows = await Achievement.find({ userId: auth.userId, kind: 'badge' }).sort({ awardedAt: -1 });
    const defById = new Map(defs.map((d) => [d.id, d]));
    const earnedIds = new Set(earnedRows.map((e) => String(e.badgeId)));
    const allDefs = await BadgeDefinition.find({ _id: { $in: earnedRows.map((e) => e.badgeId).filter(Boolean) } });
    const anyDef = new Map([...allDefs, ...defs].map((d) => [d.id, d]));
    badges = earnedRows.map((e) => {
      const d = anyDef.get(String(e.badgeId));
      return { id: e.id, badgeId: e.badgeId ? String(e.badgeId) : null, key: e.badge, name: e.title, description: d?.description ?? '', icon: d?.icon ?? 'award', awardedAt: e.awardedAt, reason: e.reason ?? null };
    });
    const cache = new Map<string, number>();
    progress = await Promise.all(defs.filter((d) => !earnedIds.has(d.id)).map(async (d) => {
      const c = d.criteria as unknown as BadgeCriteria;
      const current = await metricValue(auth.userId, c, cache);
      return { badgeId: d.id, key: d.key, name: d.name, description: d.description, icon: d.icon, criteriaText: describeCriteria(c), current: Math.min(current, c.threshold), threshold: c.threshold, percent: Math.min(100, Math.round((current / c.threshold) * 100)) };
    }));
    progress.sort((a, b) => b.percent - a.percent || a.name.localeCompare(b.name));
    void defById;
  }
  const rules = Object.values(await effectiveRules(collegeId)).map((r) => ({ key: r.key, label: r.label, description: r.description, group: r.group, points: r.points, active: r.active, maxPerUser: r.maxPerUser }));
  return {
    totalPoints: totals?.points ?? 0, awardCount: totals?.awards ?? 0, monthlyPoints: monthly?.points ?? 0,
    rank: collegeId ? await myRank(auth.userId, collegeId) : null,
    hasCollege: !!collegeId, leaderboardVisibility: (user?.leaderboardVisibility ?? 'visible') as LeaderboardVisibility,
    badges, progress, rules,
  };
}

export async function myHistory(auth: AuthContext, q: { page: number; limit: number; kind?: 'points' | 'badge' }) {
  const filter: Record<string, unknown> = { userId: auth.userId, ...(q.kind ? { kind: q.kind } : {}) };
  const [items, total] = await Promise.all([
    Achievement.find(filter).sort({ awardedAt: -1, _id: -1 }).skip(toSkip(q)).limit(q.limit),
    Achievement.countDocuments(filter),
  ]);
  return { items: items.map(awardView), meta: buildMeta(q.page, q.limit, total) };
}

export async function updateMySettings(auth: AuthContext, input: { leaderboardVisibility: LeaderboardVisibility }) {
  await User.updateOne({ _id: auth.userId }, { $set: { leaderboardVisibility: input.leaderboardVisibility } });
  return { leaderboardVisibility: input.leaderboardVisibility };
}

