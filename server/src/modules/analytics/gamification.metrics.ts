import { ANONYMOUS_NAME, type Granularity } from '@campusx/shared';
import { Achievement, Department, User } from '../../models';
import { bucketExpr, fillSeries, inRange, type Range } from './range';
import { collegeFilter, eventIdFilter, type Scope } from './scope';

const base = async (scope: Scope, range: Range) => ({ ...collegeFilter(scope), ...(await eventIdFilter(scope)), ...(scope.departmentId ? { departmentId: scope.departmentId } : {}), awardedAt: inRange(range) });

export async function gamificationTotals(scope: Scope, range: Range) {
  const m = await base(scope, range);
  const [pts, badges, topBadges, byRule, awardees, board] = await Promise.all([
    Achievement.aggregate([{ $match: { ...m, kind: 'points' } }, { $group: { _id: null, points: { $sum: '$points' }, awards: { $sum: 1 }, students: { $addToSet: '$userId' } } }, { $project: { points: 1, awards: 1, students: { $size: '$students' } } }]),
    Achievement.countDocuments({ ...m, kind: 'badge' }),
    Achievement.aggregate([{ $match: { ...m, kind: 'badge' } }, { $group: { _id: '$badge', title: { $first: '$title' }, count: { $sum: 1 } } }, { $sort: { count: -1, _id: 1 } }, { $limit: 8 }]),
    Achievement.aggregate([{ $match: { ...m, kind: 'points' } }, { $group: { _id: { $ifNull: ['$ruleKey', 'other'] }, points: { $sum: '$points' }, awards: { $sum: 1 } } }, { $sort: { points: -1, _id: 1 } }, { $limit: 8 }]),
    Achievement.aggregate([{ $match: m }, { $group: { _id: '$userId' } }, { $count: 'n' }]),
    // A leaderboard summary names people, so it exists only for a single-college view.
    scope.collegeId
      ? Achievement.aggregate([{ $match: { ...m, kind: 'points' } }, { $group: { _id: '$userId', points: { $sum: '$points' } } }, { $sort: { points: -1, _id: 1 } }, { $limit: 10 }])
      : Promise.resolve([]),
  ]);
  const p = pts[0] ?? { points: 0, awards: 0, students: 0 };
  const users = await User.find({ _id: { $in: (board as any[]).map((r) => r._id) } }).select('name departmentId leaderboardVisibility').lean();
  const depts = await Department.find({ _id: { $in: users.map((u) => u.departmentId).filter(Boolean) } }).select('name').lean();
  const byUser = new Map(users.map((u) => [String(u._id), u])), deptName = new Map(depts.map((d) => [String(d._id), d.name]));
  return {
    pointsAwarded: p.points as number, pointAwards: p.awards as number, studentsWithPoints: p.students as number,
    averagePointsPerStudent: p.students > 0 ? Math.round((p.points / p.students) * 10) / 10 : null,
    badgesAwarded: badges, achievementParticipants: awardees[0]?.n ?? 0,
    topBadges: topBadges.map((r) => ({ key: r._id as string, title: r.title as string, count: r.count as number })),
    byRule: byRule.map((r) => ({ key: r._id as string, points: r.points as number, awards: r.awards as number })),
    leaderboard: scope.collegeId
      ? (board as any[]).map((r, i) => {
          const u = byUser.get(String(r._id));
          const hidden = !u || u.leaderboardVisibility === 'anonymous'; // students who chose anonymity stay anonymous here too
          return { rank: i + 1, name: hidden ? ANONYMOUS_NAME : u!.name, department: !hidden && u!.departmentId ? deptName.get(String(u!.departmentId)) ?? null : null, points: r.points as number };
        })
      : null,
  };
}

export async function gamificationTrend(scope: Scope, range: Range, g: Granularity, buckets: string[]) {
  const m = await base(scope, range);
  const rows = await Achievement.aggregate([{ $match: m }, { $group: { _id: bucketExpr('awardedAt', g), points: { $sum: { $cond: [{ $eq: ['$kind', 'points'] }, '$points', 0] } }, badges: { $sum: { $cond: [{ $eq: ['$kind', 'badge'] }, 1, 0] } }, students: { $addToSet: '$userId' } } }, { $project: { points: 1, badges: 1, participants: { $size: '$students' } } }]);
  return fillSeries(buckets, rows, ['points', 'badges', 'participants'] as const);
}
