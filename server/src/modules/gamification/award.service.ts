import { COMPLETION_ATTENDANCE_PERCENT, POINT_RULE_CATALOG, describeCriteria, type BadgeCriteria, type PointRuleKey } from '@campusx/shared';
import { Achievement, AttendanceRecord, BadgeDefinition, Certificate, User } from '../../models';
import { withTransaction } from '../../config/db';
import { recordAudit } from '../audit/audit.service';
import { notify } from '../notifications/notify';
import { effectiveRule, ensureDefaultBadges } from './rules.service';

export type AwardStatus = 'awarded' | 'duplicate' | 'inactive' | 'capped' | 'unsupported';
export interface AwardInput {
  userId: string;
  ruleKey: PointRuleKey;
  /** Id of the thing that qualifies (an attendance event, a certificate, an analysis...). Together with the rule it is the idempotency key. */
  activityRef: string;
  eventId?: unknown;
  /** Human-readable explanation stored with the award (shown in the student's history). */
  reason?: string;
  awardedAt?: Date;
}
export interface AwardResult { status: AwardStatus; award?: any; points?: number; newBadges: any[] }

export const sourceKeyOf = (ruleKey: string, activityRef: string) => `${ruleKey}:${activityRef}`;

const dupOf = (err: any): 'source' | 'slot' | null => {
  if (err?.code !== 11000 && !String(err?.message).includes('E11000')) return null;
  const pat = err?.keyPattern ?? {};
  const msg = String(err?.message ?? '');
  if ('capSlot' in pat || msg.includes('capSlot')) return 'slot';
  return 'source';
};

/**
 * The only way points enter the system. Properties:
 *  - verified-only: callers pass ids of server records they have already checked; nothing client-supplied is trusted,
 *  - idempotent: (user, rule, activity) is unique, so replays, retries and concurrent requests award exactly once,
 *  - capped rules use numbered slots under a unique index, so a lifetime cap holds even under parallel requests,
 *  - atomic: the ledger row and the user's running total commit together or not at all.
 */
export async function awardPoints(input: AwardInput): Promise<AwardResult> {
  const none = (status: AwardStatus): AwardResult => ({ status, newBadges: [] });
  if (!(input.ruleKey in POINT_RULE_CATALOG)) return none('unsupported');
  const user = await User.findById(input.userId).select('role status collegeId departmentId');
  if (!user || user.role !== 'student' || user.status !== 'active') return none('unsupported');

  const rule = await effectiveRule(user.collegeId, input.ruleKey);
  if (!rule.active || rule.points <= 0) return none('inactive');

  const sourceKey = sourceKeyOf(input.ruleKey, input.activityRef);
  if (await Achievement.exists({ userId: user._id, sourceKey })) return none('duplicate');

  const base = {
    userId: user._id, collegeId: user.collegeId ?? null, departmentId: user.departmentId ?? null, eventId: input.eventId ?? null,
    kind: 'points' as const, ruleKey: input.ruleKey, title: POINT_RULE_CATALOG[input.ruleKey].label, points: rule.points, sourceKey,
    reason: (input.reason ?? POINT_RULE_CATALOG[input.ruleKey].label).slice(0, 300), awardedAt: input.awardedAt ?? new Date(),
  };

  const slots = rule.maxPerUser ? Array.from({ length: rule.maxPerUser }, (_, i) => i + 1) : [undefined];
  for (const capSlot of slots) {
    try {
      let award: any;
      await withTransaction(async (session) => {
        [award] = await Achievement.create([{ ...base, ...(capSlot ? { capSlot } : {}) }], { session });
        await User.updateOne({ _id: user._id }, { $inc: { points: rule.points } }, { session });
      });
      const newBadges = await evaluateBadges(String(user._id), user.collegeId ? String(user.collegeId) : null);
      return { status: 'awarded', award, points: rule.points, newBadges };
    } catch (err) {
      const kind = dupOf(err);
      if (kind === 'source') return none('duplicate'); // somebody else awarded this very activity first
      if (kind === 'slot') continue; // that cap slot is taken: try the next one
      throw err;
    }
  }
  return none('capped');
}

// ---------------------------------------------------------------------------
// Badges
// ---------------------------------------------------------------------------
type MetricCache = Map<string, number>;

/** Current value of a badge metric, computed from verified records (ledger, attendance, certificates). */
export async function metricValue(userId: string, c: BadgeCriteria, cache: MetricCache = new Map()): Promise<number> {
  const key = c.metric === 'activity_count' ? `activity:${c.ruleKey}` : c.metric;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let v = 0;
  switch (c.metric) {
    case 'total_points': {
      const [row] = await Achievement.aggregate([{ $match: { userId: new (await import('mongoose')).default.Types.ObjectId(userId), kind: 'points' } }, { $group: { _id: null, n: { $sum: '$points' } } }]);
      v = row?.n ?? 0; break;
    }
    case 'events_attended': v = (await AttendanceRecord.distinct('eventId', { userId, status: { $in: ['present', 'late'] } })).length; break;
    case 'certificates_earned': v = await Certificate.countDocuments({ userId, status: 'valid' }); break;
    case 'activity_count': v = await Achievement.countDocuments({ userId, kind: 'points', ruleKey: c.ruleKey }); break;
  }
  cache.set(key, v);
  return v;
}

/** Awards every active badge whose criteria are now met. Idempotent: (user, badge) is unique. Returns the badges newly awarded. */
export async function evaluateBadges(userId: string, collegeId: string | null): Promise<any[]> {
  if (!collegeId) return [];
  await ensureDefaultBadges(collegeId);
  const defs = await BadgeDefinition.find({ collegeId, active: true });
  if (!defs.length) return [];
  const earned = new Set((await Achievement.find({ userId, kind: 'badge', badgeId: { $in: defs.map((d) => d._id) } }).select('badgeId').lean()).map((a) => String(a.badgeId)));
  const cache: MetricCache = new Map();
  const user = await User.findById(userId).select('departmentId');
  const fresh: any[] = [];
  for (const def of defs) {
    if (earned.has(def.id)) continue;
    const criteria = def.criteria as unknown as BadgeCriteria;
    const value = await metricValue(userId, criteria, cache);
    if (value < criteria.threshold) continue;
    try {
      const award = await Achievement.create({
        userId, collegeId, departmentId: user?.departmentId ?? null, kind: 'badge', badge: def.key, badgeId: def._id, title: def.name, points: 0,
        sourceKey: `badge:${def.id}`, reason: `${describeCriteria(criteria)} — reached ${value}`, awardedAt: new Date(),
      });
      fresh.push(award);
      await recordAudit({ actor: null, collegeId, action: 'gamification.badge.awarded', entityType: 'Achievement', entityId: award.id, metadata: { userId, badge: def.key, badgeId: def.id, value, threshold: criteria.threshold } });
      await notify([{ userId, collegeId, type: 'achievement_earned', title: `New badge: ${def.name}`, message: `${def.description} (${describeCriteria(criteria)})`, link: '/app/achievements', dedupeKey: `badge:${def.id}` }]);
    } catch (err: any) {
      if (err?.code !== 11000) throw err; // a parallel evaluation already awarded it
    }
  }
  return fresh;
}

export { COMPLETION_ATTENDANCE_PERCENT };
