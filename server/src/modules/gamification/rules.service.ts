import type { Request } from 'express';
import { BADGE_ICONS, DEFAULT_BADGES, POINT_RULE_CATALOG, POINT_RULE_KEYS, describeCriteria, type BadgeCriteria, type PointRuleKey } from '@campusx/shared';
import { Achievement, BadgeDefinition, PointRule } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { requireTenant } from '../../utils/tenant';
import { recordAudit } from '../audit/audit.service';

export interface EffectiveRule {
  key: PointRuleKey; label: string; description: string; group: 'events' | 'career';
  points: number; active: boolean; maxPerUser: number | null; isDefault: boolean; defaultPoints: number; defaultMaxPerUser: number | null;
}

const fromCatalog = (key: PointRuleKey, doc?: any): EffectiveRule => {
  const c = POINT_RULE_CATALOG[key];
  return {
    key, label: c.label, description: c.description, group: c.group,
    points: doc ? doc.points : c.defaultPoints, active: doc ? !!doc.active : true,
    maxPerUser: doc ? (doc.maxPerUser ?? null) : c.defaultMaxPerUser, isDefault: !doc, defaultPoints: c.defaultPoints, defaultMaxPerUser: c.defaultMaxPerUser,
  };
};

/** Rules in force for a college (catalogue defaults + the college's overrides). External students (no college) use the defaults. */
export async function effectiveRules(collegeId: unknown | null): Promise<Record<PointRuleKey, EffectiveRule>> {
  const docs = collegeId ? await PointRule.find({ collegeId }) : [];
  const by = new Map(docs.map((d) => [d.key as string, d]));
  return Object.fromEntries(POINT_RULE_KEYS.map((k) => [k, fromCatalog(k, by.get(k))])) as Record<PointRuleKey, EffectiveRule>;
}

export async function effectiveRule(collegeId: unknown | null, key: PointRuleKey): Promise<EffectiveRule> {
  const doc = collegeId ? await PointRule.findOne({ collegeId, key }) : null;
  return fromCatalog(key, doc);
}

/** Any signed-in member of a college may read how points are calculated; super admins have no college and see the defaults. */
export async function listRules(auth: AuthContext) {
  return Object.values(await effectiveRules(auth.collegeId));
}

export async function updateRule(auth: AuthContext, key: PointRuleKey, input: { points?: number; active?: boolean; maxPerUser?: number | null }, req: Request) {
  const collegeId = requireTenant(auth);
  const before = (await effectiveRules(collegeId))[key];
  const set = {
    points: input.points ?? before.points, active: input.active ?? before.active,
    maxPerUser: input.maxPerUser === undefined ? before.maxPerUser : input.maxPerUser, updatedBy: auth.userId,
  };
  const doc = await PointRule.findOneAndUpdate({ collegeId, key }, { $set: set, $setOnInsert: { collegeId, key } }, { upsert: true, new: true, runValidators: true });
  const after = fromCatalog(key, doc);
  await recordAudit({ req, collegeId, action: 'gamification.rule.update', entityType: 'PointRule', entityId: doc!.id, metadata: { key, before: { points: before.points, active: before.active, maxPerUser: before.maxPerUser }, after: { points: after.points, active: after.active, maxPerUser: after.maxPerUser } } });
  return after;
}

// ---------------------------------------------------------------------------
// Badges
// ---------------------------------------------------------------------------
export const MAX_BADGES_PER_COLLEGE = 50;

export const badgeView = (b: any, extra: Record<string, unknown> = {}) => ({
  id: b.id, key: b.key, name: b.name, description: b.description, icon: b.icon, active: !!b.active, isDefault: !!b.isDefault,
  criteria: { metric: b.criteria.metric, threshold: b.criteria.threshold, ...(b.criteria.ruleKey ? { ruleKey: b.criteria.ruleKey } : {}) },
  criteriaText: describeCriteria(b.criteria as BadgeCriteria), ...extra,
});

/** Seeds the default badges of a college. Insert-only upserts: race-safe, and never re-activates a badge an admin switched off. */
export async function ensureDefaultBadges(collegeId: any): Promise<void> {
  if ((await BadgeDefinition.countDocuments({ collegeId, isDefault: true })) >= DEFAULT_BADGES.length) return;
  await BadgeDefinition.bulkWrite(DEFAULT_BADGES.map((d) => ({
    updateOne: { filter: { collegeId, key: d.key }, update: { $setOnInsert: { collegeId, key: d.key, name: d.name, description: d.description, icon: d.icon, criteria: d.criteria, active: true, isDefault: true } }, upsert: true },
  })), { ordered: false }).catch((err) => { if (err?.code !== 11000 && !String(err?.message).includes('E11000')) throw err; });
}

export async function listBadges(auth: AuthContext, opts: { all?: boolean } = {}) {
  const collegeId = requireTenant(auth);
  await ensureDefaultBadges(collegeId);
  const manage = auth.role === 'college_admin';
  const defs = await BadgeDefinition.find({ collegeId, ...(manage && opts.all ? {} : { active: true }) }).sort({ createdAt: 1, key: 1 });
  if (!manage) return defs.map((b) => badgeView(b));
  const counts = await Achievement.aggregate([{ $match: { kind: 'badge', badgeId: { $in: defs.map((d) => d._id) } } }, { $group: { _id: '$badgeId', n: { $sum: 1 } } }]);
  const by = new Map(counts.map((c) => [String(c._id), c.n]));
  return defs.map((b) => badgeView(b, { awardedCount: by.get(b.id) ?? 0 }));
}

const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '');

export interface BadgeInput { name: string; description: string; icon?: (typeof BADGE_ICONS)[number]; criteria: BadgeCriteria; active?: boolean }

export async function createBadge(auth: AuthContext, input: BadgeInput, req: Request) {
  const collegeId = requireTenant(auth);
  await ensureDefaultBadges(collegeId);
  if ((await BadgeDefinition.countDocuments({ collegeId })) >= MAX_BADGES_PER_COLLEGE) throw Errors.conflict(`A college can have at most ${MAX_BADGES_PER_COLLEGE} badges. Deactivate unused ones instead.`, 'BADGE_LIMIT');
  const key = slug(input.name);
  if (key.length < 2) throw Errors.validation([{ path: 'name', message: 'The name needs at least two letters or digits' }]);
  try {
    const b = await BadgeDefinition.create({ collegeId, key, name: input.name, description: input.description, icon: input.icon ?? 'award', criteria: input.criteria, active: input.active ?? true, createdBy: auth.userId, updatedBy: auth.userId });
    await recordAudit({ req, collegeId, action: 'gamification.badge.create', entityType: 'BadgeDefinition', entityId: b.id, metadata: { key, criteria: input.criteria, active: b.active } });
    return badgeView(b, { awardedCount: 0 });
  } catch (err: any) {
    if (err?.code === 11000) throw Errors.conflict('A badge with this name already exists in your college', 'BADGE_EXISTS');
    throw err;
  }
}

export async function updateBadge(auth: AuthContext, id: string, patch: Partial<BadgeInput>, req: Request) {
  const collegeId = requireTenant(auth);
  const b = await BadgeDefinition.findOne({ _id: id, collegeId });
  if (!b) throw Errors.notFound('Badge not found');
  const before = badgeView(b);
  for (const k of ['name', 'description', 'icon', 'active'] as const) if (patch[k] !== undefined) (b as any)[k] = patch[k];
  if (patch.criteria) b.set('criteria', patch.criteria.metric === 'activity_count' ? patch.criteria : { metric: patch.criteria.metric, threshold: patch.criteria.threshold, ruleKey: undefined });
  b.updatedBy = auth.userId as any;
  await b.save();
  const after = badgeView(b);
  const changed = (Object.keys(after) as (keyof typeof after)[]).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  await recordAudit({ req, collegeId, action: patch.active !== undefined && changed.length === 1 && changed[0] === 'active' ? (patch.active ? 'gamification.badge.activate' : 'gamification.badge.deactivate') : 'gamification.badge.update', entityType: 'BadgeDefinition', entityId: b.id, metadata: { key: b.key, changed, before: Object.fromEntries(changed.map((k) => [k, before[k]])), after: Object.fromEntries(changed.map((k) => [k, after[k]])) } });
  return after;
}
