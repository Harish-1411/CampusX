import { reserveTenantAiRequest } from '../tenants/tenant.limits';
import mongoose from 'mongoose';
import type { AiFeature } from '@campusx/shared';
import { env } from '../../config/env';
import { AIUsageCounter, AIUsageLog } from '../../models';
import type { AuthContext } from '../../types/auth';
import { AppError } from '../../utils/errors';
import { getAiProvider, modelFor, AiProviderError, type AiCompletion, type AiRequest } from './provider';

export const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);
export const nextUtcMidnight = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));

const oid = (id: string | null) => (id ? new mongoose.Types.ObjectId(id) : null);

type Actor = Pick<AuthContext, 'userId' | 'collegeId'>;

async function log(actor: Actor, feature: AiFeature, row: { status: 'success' | 'error' | 'rate_limited' | 'blocked'; provider?: string; model?: string; errorCode?: string; inputTokens?: number; outputTokens?: number; latencyMs?: number; streamed?: boolean; estimated?: boolean }) {
  try {
    await AIUsageLog.create({
      userId: oid(actor.userId), collegeId: oid(actor.collegeId), feature, status: row.status, provider: row.provider, model: row.model, errorCode: row.errorCode,
      inputTokens: row.inputTokens ?? 0, outputTokens: row.outputTokens ?? 0, latencyMs: row.latencyMs ?? 0, streamed: !!row.streamed, estimatedTokens: !!row.estimated,
    });
  } catch (err) { console.error('[ai] failed to write usage log', (err as Error).message); } // logging must never break the feature
}

function limitError(kind: 'requests' | 'tokens') {
  const resetsAt = nextUtcMidnight().toISOString();
  return new AppError(429, 'AI_LIMIT_REACHED',
    kind === 'requests'
      ? `You have reached today’s limit of ${env.AI_DAILY_REQUEST_LIMIT} AI requests. The limit resets at ${resetsAt.slice(11, 16)} UTC.`
      : `You have reached today’s AI usage allowance (${env.AI_DAILY_TOKEN_LIMIT.toLocaleString('en-US')} tokens). It resets at ${resetsAt.slice(11, 16)} UTC.`,
    { limit: kind === 'requests' ? env.AI_DAILY_REQUEST_LIMIT : env.AI_DAILY_TOKEN_LIMIT, resource: kind, resetsAt });
}

/**
 * Atomically reserves one request for today. The conditional upsert plus the unique (userId, day) index means that when
 * the counter already sits at the limit the "insert" half collides (E11000), so concurrent requests can never exceed it.
 */
export async function reserveRequest(actor: Actor): Promise<void> {
  const userId = oid(actor.userId)!;
  const day = utcDay();
  const existing = await AIUsageCounter.findOne({ userId, day }).select('tokens').lean();
  if (existing && existing.tokens >= env.AI_DAILY_TOKEN_LIMIT) throw limitError('tokens');
  const bump = { $inc: { requests: 1 } };
  const underLimit = { userId, day, requests: { $lt: env.AI_DAILY_REQUEST_LIMIT } };
  try {
    await AIUsageCounter.findOneAndUpdate(underLimit, { ...bump, $setOnInsert: { collegeId: oid(actor.collegeId), expiresAt: new Date(nextUtcMidnight().getTime() + 2 * 86_400_000) } }, { upsert: true });
  } catch (err: any) {
    if (err?.code !== 11000) throw err;
    // E11000 has TWO causes: (a) the counter exists and is AT the limit, or (b) another request created today's counter a
    // moment ago (first request of the day, racing). Telling them apart: retry the conditional increment on the now-existing
    // document. It matches in case (b) and only fails to match when the limit has genuinely been reached.
    const res = await AIUsageCounter.updateOne(underLimit, bump);
    if (res.matchedCount === 0) throw limitError('requests');
  }
}

async function addTokens(actor: Actor, tokens: number) {
  if (tokens <= 0) return;
  try { await AIUsageCounter.updateOne({ userId: oid(actor.userId), day: utcDay() }, { $inc: { tokens } }); }
  catch (err) { console.error('[ai] failed to add token usage', (err as Error).message); }
}

export type CallOptions = Omit<AiRequest, 'maxTokens' | 'model'> & { maxTokens?: number };

/**
 * The ONLY way application code talks to an AI provider. Per call it: checks configuration, enforces the per-user daily
 * limits, applies the model tier and output cap, then records usage (without any prompt/answer text) on success or failure.
 */
export class GuardedAi {
  constructor(private readonly actor: Actor, private readonly feature: AiFeature, private readonly tier: 'standard' | 'heavy' = 'standard') {}

  private request(req: CallOptions): AiRequest {
    return { ...req, model: modelFor(this.tier), maxTokens: req.maxTokens ?? (this.tier === 'heavy' ? env.AI_HEAVY_MAX_OUTPUT_TOKENS : env.AI_MAX_OUTPUT_TOKENS) };
  }

  private async run(req: CallOptions, streamed: boolean, exec: (provider: ReturnType<typeof getAiProvider>, r: AiRequest) => Promise<AiCompletion>): Promise<AiCompletion> {
    const provider = getAiProvider(); // throws AI_NOT_CONFIGURED before anything is reserved or logged
    // Slice 8: the college's switch and monthly request limit come first; the per-student daily limit second.
    let releaseTenant: () => Promise<void>;
    try { releaseTenant = await reserveTenantAiRequest(this.actor.collegeId); }
    catch (err) {
      if (err instanceof AppError && (err.code === 'TENANT_LIMIT_REACHED' || err.code === 'FEATURE_DISABLED')) await log(this.actor, this.feature, { status: err.code === 'FEATURE_DISABLED' ? 'blocked' : 'rate_limited', provider: provider.id, errorCode: err.code, streamed });
      throw err;
    }
    try { await reserveRequest(this.actor); }
    catch (err) {
      await releaseTenant();
      if (err instanceof AppError && err.code === 'AI_LIMIT_REACHED') await log(this.actor, this.feature, { status: 'rate_limited', provider: provider.id, errorCode: 'AI_LIMIT_REACHED', streamed });
      throw err;
    }
    const started = Date.now();
    try {
      const out = await exec(provider, this.request(req));
      await addTokens(this.actor, out.usage.inputTokens + out.usage.outputTokens);
      await log(this.actor, this.feature, { status: 'success', provider: provider.id, model: out.model, inputTokens: out.usage.inputTokens, outputTokens: out.usage.outputTokens, latencyMs: Date.now() - started, streamed, estimated: out.usage.estimated });
      return out;
    } catch (err) {
      const code = err instanceof AiProviderError ? err.aiCode : err instanceof AppError ? err.code : 'AI_INTERNAL';
      await log(this.actor, this.feature, { status: 'error', provider: provider.id, errorCode: code, latencyMs: Date.now() - started, streamed });
      throw err;
    }
  }

  complete(req: CallOptions): Promise<AiCompletion> { return this.run(req, false, (p, r) => p.complete(r)); }
  stream(req: CallOptions, onDelta: (t: string) => void): Promise<AiCompletion> { return this.run(req, true, (p, r) => p.stream(r, onDelta)); }
}

export const createAi = (actor: Actor, feature: AiFeature, tier: 'standard' | 'heavy' = 'standard') => new GuardedAi(actor, feature, tier);
