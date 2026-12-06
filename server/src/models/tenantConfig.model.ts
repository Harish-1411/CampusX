import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { TENANT_LIMIT_MAX } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

/** `null` = no limit. Whole numbers only. */
const limit = { type: Number, default: null, min: 0, max: TENANT_LIMIT_MAX, validate: { validator: (v: unknown) => v === null || v === undefined || Number.isInteger(v), message: 'Limits must be whole numbers' } };

/**
 * Slice 8: per-college configuration set by platform administrators. One document per college (created lazily, the first time
 * a limit or switch is saved). There is NO billing or plan model in CampusX, so this is a plain configuration: nothing here
 * charges anyone and no subscription tiers are implied.
 */
const tenantConfigSchema = new Schema(
  {
    collegeId: ref('College', { required: true }),
    limits: { maxUsers: limit, maxEvents: limit, maxCertificates: limit, maxAiRequestsPerMonth: limit },
    features: {
      ai: { type: Boolean, default: true },
      certificates: { type: Boolean, default: true },
      studentAnalytics: { type: Boolean, default: true },
    },
    notes: { type: String, trim: true, maxlength: 500 },
    updatedBy: ref('User', { default: null }),
    /** Bumped inside the transaction that checks a count limit; the write conflict serialises concurrent creates of one tenant. */
    gateSeq: { type: Number, default: 0 },
  },
  { timestamps: true, toJSON: jsonOptions(['gateSeq']) },
);
tenantConfigSchema.index({ collegeId: 1 }, { unique: true });

export type TenantConfigAttrs = InferSchemaType<typeof tenantConfigSchema>;
export type TenantConfigDoc = HydratedDocument<TenantConfigAttrs>;
export const TenantConfig = model('TenantConfig', tenantConfigSchema);

/** Monthly AI request counter per college. The unique (collegeId, period) index + conditional update make the reservation atomic. */
const tenantUsageSchema = new Schema(
  {
    collegeId: ref('College', { required: true }),
    period: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
    aiRequests: { type: Number, default: 0, min: 0 },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);
tenantUsageSchema.index({ collegeId: 1, period: 1 }, { unique: true });
tenantUsageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const TenantUsageCounter = model('TenantUsageCounter', tenantUsageSchema);
