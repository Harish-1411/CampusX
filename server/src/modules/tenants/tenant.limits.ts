import mongoose, { type ClientSession } from 'mongoose';
import { TENANT_LIMIT_META, type TenantFeatureKey, type TenantLimitKey } from '@campusx/shared';
import { withTransaction } from '../../config/db';
import { AIUsageLog, Certificate, Event, TenantConfig, TenantUsageCounter, User } from '../../models';
import { AppError } from '../../utils/errors';
import { getTenantConfig } from './tenant.config';

const oid = (v: string) => new mongoose.Types.ObjectId(v);

/** UTC calendar month key, e.g. "2026-12". */
export const utcMonth = (d = new Date()) => d.toISOString().slice(0, 7);
const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const nextMonthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));

export type CountLimitKey = Exclude<TenantLimitKey, 'maxAiRequestsPerMonth'>;

/** What each count-based limit counts. The same definitions feed the usage page, so “used” always matches what is enforced. */
export async function countResource(collegeId: string, key: CountLimitKey, session?: ClientSession): Promise<number> {
  const id = oid(collegeId);
  if (key === 'maxUsers') return User.countDocuments({ collegeId: id, status: { $in: ['active', 'pending_approval', 'suspended'] } }).session(session ?? null);
  if (key === 'maxEvents') return Event.countDocuments({ collegeId: id, status: { $ne: 'cancelled' } }).session(session ?? null);
  return Certificate.countDocuments({ collegeId: id, status: 'valid' }).session(session ?? null);
}

export function limitError(key: TenantLimitKey, limit: number, used: number) {
  const meta = TENANT_LIMIT_META[key];
  return new AppError(403, 'TENANT_LIMIT_REACHED', `Your college has reached its limit of ${limit.toLocaleString('en-US')} ${meta.unit}. Ask a platform administrator to raise it.`, { resource: key, limit, used });
}

export function featureError(feature: TenantFeatureKey) {
  const what = { ai: 'AI features are', certificates: 'Certificate issuing is', studentAnalytics: 'Student analytics are' }[feature];
  return new AppError(403, 'FEATURE_DISABLED', `${what} switched off for your college.`, { feature });
}

export async function assertFeature(collegeId: string | null | undefined, feature: TenantFeatureKey): Promise<void> {
  if (!collegeId) return; // independent students belong to no tenant
  const cfg = await TenantConfig.findOne({ collegeId }).select('features').lean();
  if (cfg?.features?.[feature] === false) throw featureError(feature);
}

/**
 * Runs `work` so that creating one more `key` record can never push the tenant past its limit — even under concurrency.
 * With no limit configured it simply runs `work` (no transaction). With a limit, the check and the insert share one
 * transaction that first writes the tenant's config document: concurrent transactions of the same tenant then conflict on that
 * write and are retried one after another, so the count each of them sees is exact. Existing data is never touched.
 * `work` receives the session and MUST use it for its inserts. Do not perform external side effects (e-mail) inside `work`.
 */
export async function withLimit<T>(collegeId: string | null | undefined, key: CountLimitKey, work: (session?: ClientSession) => Promise<T>): Promise<T> {
  if (!collegeId) return work();
  const cfg = await TenantConfig.findOne({ collegeId }).select('limits').lean();
  if (typeof cfg?.limits?.[key] !== 'number') return work();
  return withTransaction(async (session) => {
    await enforceInSession(collegeId, key, session);
    return work(session);
  });
}

/**
 * The check half of `withLimit`, for code that already runs inside a transaction (certificate issuing). Does nothing — and writes
 * nothing — when the tenant has no limit for `key`; otherwise serialises concurrent creates of the tenant and throws at the limit.
 */
export async function enforceInSession(collegeId: string | null | undefined, key: CountLimitKey, session: ClientSession): Promise<void> {
  if (!collegeId) return;
  const peek = await TenantConfig.findOne({ collegeId }).select('limits').session(session).lean();
  if (typeof peek?.limits?.[key] !== 'number') return;
  await TenantConfig.updateOne({ collegeId }, { $inc: { gateSeq: 1 } }, { session });
  // The limit may have changed while this transaction waited its turn: use the value as it is now.
  const fresh = await TenantConfig.findOne({ collegeId }).select('limits').session(session).lean();
  const current = fresh?.limits?.[key];
  if (typeof current === 'number') {
    const used = await countResource(collegeId, key, session);
    if (used >= current) throw limitError(key, current, used);
  }
}

// ---------------------------------------------------------------------------
// AI requests per month
// ---------------------------------------------------------------------------
async function seedCounter(collegeId: string, period: string) {
  const start = new Date(`${period}-01T00:00:00.000Z`);
  const already = await AIUsageLog.countDocuments({ collegeId: oid(collegeId), status: { $in: ['success', 'error'] }, createdAt: { $gte: start, $lt: nextMonthStart(start) } });
  try {
    await TenantUsageCounter.updateOne({ collegeId, period }, { $setOnInsert: { aiRequests: already, expiresAt: new Date(nextMonthStart(start).getTime() + 62 * 86_400_000) } }, { upsert: true });
  } catch (err: any) {
    if (err?.code !== 11000) throw err; // another request seeded it first
  }
}

/**
 * Atomically reserves one AI request for the college's current month. The counter is seeded once from the real call log, so
 * requests made before the counter existed are included. Returns a release function for a request that fails before running.
 */
export async function reserveTenantAiRequest(collegeId: string | null | undefined): Promise<() => Promise<void>> {
  if (!collegeId) return async () => undefined;
  const cfg = await getTenantConfig(collegeId);
  if (!cfg.features.ai) throw featureError('ai');
  const limit = cfg.limits.maxAiRequestsPerMonth;
  const period = utcMonth();
  if (limit === 0) throw limitError('maxAiRequestsPerMonth', 0, 0);

  const filter: Record<string, unknown> = { collegeId: oid(collegeId), period };
  if (limit !== null) filter.aiRequests = { $lt: limit };
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await TenantUsageCounter.updateOne(filter, { $inc: { aiRequests: 1 } });
    if (res.matchedCount === 1) return async () => { await TenantUsageCounter.updateOne({ collegeId: oid(collegeId), period, aiRequests: { $gt: 0 } }, { $inc: { aiRequests: -1 } }).catch(() => undefined); };
    const exists = await TenantUsageCounter.exists({ collegeId: oid(collegeId), period });
    if (exists) { // at the limit
      const row = await TenantUsageCounter.findOne({ collegeId: oid(collegeId), period }).select('aiRequests').lean();
      throw limitError('maxAiRequestsPerMonth', limit ?? 0, row?.aiRequests ?? limit ?? 0);
    }
    await seedCounter(collegeId, period);
  }
  throw limitError('maxAiRequestsPerMonth', limit ?? 0, limit ?? 0);
}

export async function aiRequestsThisMonth(collegeId: string): Promise<number> {
  const row = await TenantUsageCounter.findOne({ collegeId: oid(collegeId), period: utcMonth() }).select('aiRequests').lean();
  if (row) return row.aiRequests;
  // No counter yet this month: the call log is the source of truth.
  return AIUsageLog.countDocuments({ collegeId: oid(collegeId), status: { $in: ['success', 'error'] }, createdAt: { $gte: monthStart(), $lt: nextMonthStart() } });
}
