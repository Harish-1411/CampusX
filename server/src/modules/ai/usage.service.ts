import mongoose from 'mongoose';
import { AI_FEATURES, type AiFeature, type UsageCallDto, type UsageDto } from '@campusx/shared';
import { env } from '../../config/env';
import { AIUsageCounter, AIUsageLog } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { buildMeta } from '../../utils/response';
import { toSkip } from '../../utils/pagination';
import { nextUtcMidnight, utcDay } from './guard';

const oid = (id: string) => new mongoose.Types.ObjectId(id);

function lastDays(n: number) {
  const days: string[] = [];
  for (let i = n - 1; i >= 0; i--) days.push(utcDay(new Date(Date.now() - i * 86_400_000)));
  return days;
}

async function aggregate(match: Record<string, unknown>) {
  const since = new Date(Date.now() - 30 * 86_400_000);
  const base = { ...match, createdAt: { $gte: since } };
  const counted = { $in: ['$status', ['success', 'error']] }; // blocked / rate-limited attempts never reached the provider
  const [daily, features, totals] = await Promise.all([
    AIUsageLog.aggregate([{ $match: base }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, requests: { $sum: { $cond: [counted, 1, 0] } }, tokens: { $sum: { $add: ['$inputTokens', '$outputTokens'] } } } }]),
    AIUsageLog.aggregate([{ $match: base }, { $group: { _id: '$feature', requests: { $sum: { $cond: [counted, 1, 0] } }, tokens: { $sum: { $add: ['$inputTokens', '$outputTokens'] } }, errors: { $sum: { $cond: [{ $eq: ['$status', 'error'] }, 1, 0] } } } }]),
    AIUsageLog.aggregate([{ $match: base }, { $group: { _id: null, requests: { $sum: { $cond: [counted, 1, 0] } }, tokens: { $sum: { $add: ['$inputTokens', '$outputTokens'] } }, errors: { $sum: { $cond: [{ $eq: ['$status', 'error'] }, 1, 0] } }, latency: { $avg: { $cond: [{ $eq: ['$status', 'success'] }, '$latencyMs', null] } } } }]),
  ]);
  const byDay = new Map(daily.map((d) => [d._id as string, d]));
  return {
    last30Days: lastDays(30).map((day) => ({ day, requests: byDay.get(day)?.requests ?? 0, tokens: byDay.get(day)?.tokens ?? 0 })),
    byFeature: AI_FEATURES.map((f) => { const r = features.find((x) => x._id === f); return { feature: f as AiFeature, requests: r?.requests ?? 0, tokens: r?.tokens ?? 0, errors: r?.errors ?? 0 }; }).filter((f) => f.requests || f.errors),
    totals: { requests: totals[0]?.requests ?? 0, tokens: totals[0]?.tokens ?? 0, errors: totals[0]?.errors ?? 0, averageLatencyMs: Math.round(totals[0]?.latency ?? 0) },
  };
}

export async function myUsage(auth: AuthContext): Promise<UsageDto> {
  const [counter, agg] = await Promise.all([AIUsageCounter.findOne({ userId: oid(auth.userId), day: utcDay() }).lean(), aggregate({ userId: oid(auth.userId) })]);
  return { today: { requests: counter?.requests ?? 0, tokens: counter?.tokens ?? 0, requestLimit: env.AI_DAILY_REQUEST_LIMIT, tokenLimit: env.AI_DAILY_TOKEN_LIMIT, resetsAt: nextUtcMidnight().toISOString() }, ...agg };
}

export async function myCalls(auth: AuthContext, q: { page: number; limit: number }) {
  const filter = { userId: oid(auth.userId) };
  const [rows, total] = await Promise.all([AIUsageLog.find(filter).sort({ createdAt: -1 }).skip(toSkip(q)).limit(q.limit), AIUsageLog.countDocuments(filter)]);
  const items: UsageCallDto[] = rows.map((r) => ({ id: String(r._id), feature: r.feature as AiFeature, status: r.status, model: r.model ?? null, inputTokens: r.inputTokens, outputTokens: r.outputTokens, latencyMs: r.latencyMs, errorCode: r.errorCode ?? null, streamed: r.streamed, createdAt: new Date((r as any).createdAt).toISOString() }));
  return { items, meta: buildMeta(q.page, q.limit, total) };
}

/** College admins see totals only: never a student's name, prompt, answer or resume. */
export async function collegeUsage(auth: AuthContext) {
  if (!auth.collegeId) throw Errors.forbidden('Your account is not attached to a college.');
  const match = { collegeId: oid(auth.collegeId) };
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [agg, users] = await Promise.all([aggregate(match), AIUsageLog.distinct('userId', { ...match, createdAt: { $gte: since }, status: { $in: ['success', 'error'] } })]);
  return { ...agg, activeStudents: users.length, errorRate: agg.totals.requests ? Math.round((agg.totals.errors / agg.totals.requests) * 1000) / 10 : 0 };
}
