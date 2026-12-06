import { AI_FEATURES, rate, type Granularity } from '@campusx/shared';
import { AIUsageLog, TenantConfig } from '../../models';
import { bucketExpr, fillSeries, inRange, type Range } from './range';
import { collegeFilter, type Scope } from './scope';

/** Below this many distinct users, “active users” is withheld so a single person's usage cannot be inferred from an aggregate. */
export const MIN_COHORT = 3;
const counted = { $in: ['$status', ['success', 'error']] }; // blocked / rate-limited attempts never reached the provider

/** The AI log carries neither events nor departments, so those filters make the section unavailable instead of silently ignoring them. */
export const aiAvailable = (scope: Scope) => !scope.eventId && !scope.departmentId && !scope.category;

export async function aiTotals(scope: Scope, range: Range) {
  const m = { ...collegeFilter(scope), createdAt: inRange(range) };
  const [tot, byFeature, users, featureOn] = await Promise.all([
    AIUsageLog.aggregate([{ $match: m }, { $group: { _id: null, requests: { $sum: { $cond: [counted, 1, 0] } }, tokens: { $sum: { $add: ['$inputTokens', '$outputTokens'] } }, errors: { $sum: { $cond: [{ $eq: ['$status', 'error'] }, 1, 0] } }, limitHits: { $sum: { $cond: [{ $eq: ['$status', 'rate_limited'] }, 1, 0] } }, blocked: { $sum: { $cond: [{ $eq: ['$status', 'blocked'] }, 1, 0] } }, latency: { $avg: { $cond: [{ $eq: ['$status', 'success'] }, '$latencyMs', null] } } } }]),
    AIUsageLog.aggregate([{ $match: m }, { $group: { _id: '$feature', requests: { $sum: { $cond: [counted, 1, 0] } }, tokens: { $sum: { $add: ['$inputTokens', '$outputTokens'] } }, errors: { $sum: { $cond: [{ $eq: ['$status', 'error'] }, 1, 0] } } } }]),
    AIUsageLog.aggregate([{ $match: { ...m, status: { $in: ['success', 'error'] } } }, { $group: { _id: '$userId' } }, { $count: 'n' }]),
    scope.collegeId ? TenantConfig.findOne({ collegeId: scope.collegeId }).select('features.ai').lean() : Promise.resolve(null),
  ]);
  const t = tot[0] ?? { requests: 0, tokens: 0, errors: 0, limitHits: 0, blocked: 0, latency: null };
  const activeUsers = users[0]?.n ?? 0;
  return {
    requests: t.requests as number, tokens: t.tokens as number, errors: t.errors as number, errorRate: rate(t.errors, t.requests),
    averageLatencyMs: t.latency === null ? null : Math.round(t.latency), limitHits: t.limitHits as number, blocked: t.blocked as number,
    activeUsers: activeUsers >= MIN_COHORT ? activeUsers : null, activeUsersWithheld: activeUsers > 0 && activeUsers < MIN_COHORT,
    featureEnabled: (featureOn as any)?.features?.ai !== false,
    byFeature: AI_FEATURES.map((f) => { const r = byFeature.find((x) => x._id === f); return { key: f as string, requests: r?.requests ?? 0, tokens: r?.tokens ?? 0, errors: r?.errors ?? 0 }; }).filter((f) => f.requests || f.errors),
  };
}

export async function aiTrend(scope: Scope, range: Range, g: Granularity, buckets: string[]) {
  const rows = await AIUsageLog.aggregate([{ $match: { ...collegeFilter(scope), createdAt: inRange(range) } }, { $group: { _id: bucketExpr('createdAt', g), requests: { $sum: { $cond: [counted, 1, 0] } }, tokens: { $sum: { $add: ['$inputTokens', '$outputTokens'] } }, errors: { $sum: { $cond: [{ $eq: ['$status', 'error'] }, 1, 0] } } } }]);
  return fillSeries(buckets, rows, ['requests', 'tokens', 'errors'] as const);
}
