import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { AI_FEATURES } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

/** One row per provider call. Contains NO prompt or answer text, only metadata, so it is safe to aggregate for admins. */
const logSchema = new Schema(
  {
    userId: ref('User', { required: true }),
    collegeId: ref('College', { default: null }),
    feature: { type: String, enum: AI_FEATURES, required: true },
    provider: { type: String, maxlength: 40 },
    model: { type: String, maxlength: 120 },
    status: { type: String, enum: ['success', 'error', 'rate_limited', 'blocked'], required: true },
    errorCode: { type: String, maxlength: 60 },
    inputTokens: { type: Number, default: 0, min: 0 },
    outputTokens: { type: Number, default: 0, min: 0 },
    latencyMs: { type: Number, default: 0, min: 0 },
    streamed: { type: Boolean, default: false },
    estimatedTokens: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false }, toJSON: jsonOptions(['userId', 'collegeId']) },
);
logSchema.index({ userId: 1, createdAt: -1 });
logSchema.index({ collegeId: 1, createdAt: -1 });
logSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 400 });

/**
 * Per-user, per-UTC-day counters used to ENFORCE limits. The unique (userId, day) index plus a conditional upsert
 * makes the "reserve one request" step atomic, so concurrent calls can never exceed the daily limit.
 */
const counterSchema = new Schema(
  {
    userId: ref('User', { required: true }),
    collegeId: ref('College', { default: null }),
    day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    requests: { type: Number, default: 0, min: 0 },
    tokens: { type: Number, default: 0, min: 0 },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);
counterSchema.index({ userId: 1, day: 1 }, { unique: true });
counterSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type AIUsageLogAttrs = InferSchemaType<typeof logSchema>;
export type AIUsageLogDoc = HydratedDocument<AIUsageLogAttrs>;
export const AIUsageLog = model('AIUsageLog', logSchema);
export const AIUsageCounter = model('AIUsageCounter', counterSchema);
