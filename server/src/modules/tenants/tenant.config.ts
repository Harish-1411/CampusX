import type { Request } from 'express';
import { TENANT_FEATURE_KEYS, TENANT_LIMIT_KEYS, type TenantFeatureKey, type TenantLimitKey } from '@campusx/shared';
import { College, TenantConfig } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { recordAudit } from '../audit/audit.service';

export interface TenantConfigView {
  collegeId: string;
  limits: Record<TenantLimitKey, number | null>;
  features: Record<TenantFeatureKey, boolean>;
  notes: string | null;
  updatedAt: string | null;
  /** False until a platform administrator saves the first configuration: everything is then unlimited and enabled. */
  configured: boolean;
}

const defaults = (collegeId: string): TenantConfigView => ({
  collegeId,
  limits: Object.fromEntries(TENANT_LIMIT_KEYS.map((k) => [k, null])) as Record<TenantLimitKey, number | null>,
  features: Object.fromEntries(TENANT_FEATURE_KEYS.map((k) => [k, true])) as Record<TenantFeatureKey, boolean>,
  notes: null,
  updatedAt: null,
  configured: false,
});

export function toView(collegeId: string, doc: any | null): TenantConfigView {
  const d = defaults(collegeId);
  if (!doc) return d;
  for (const k of TENANT_LIMIT_KEYS) d.limits[k] = typeof doc.limits?.[k] === 'number' ? doc.limits[k] : null;
  for (const k of TENANT_FEATURE_KEYS) d.features[k] = doc.features?.[k] !== false;
  d.notes = doc.notes ?? null;
  d.updatedAt = doc.updatedAt ? new Date(doc.updatedAt).toISOString() : null;
  d.configured = true;
  return d;
}

export async function getTenantConfig(collegeId: string): Promise<TenantConfigView> {
  return toView(collegeId, await TenantConfig.findOne({ collegeId }).lean());
}

export interface ConfigPatch {
  limits?: Partial<Record<TenantLimitKey, number | null>>;
  features?: Partial<Record<TenantFeatureKey, boolean>>;
  notes?: string | null;
}

/** Platform administrators only (route-level permission). The change and its audit record are written together. */
export async function updateTenantConfig(auth: AuthContext, collegeId: string, patch: ConfigPatch, req: Request): Promise<TenantConfigView> {
  const college = await College.findById(collegeId).select('name').lean();
  if (!college) throw Errors.notFound();
  const before = await getTenantConfig(collegeId);

  const $set: Record<string, unknown> = { updatedBy: auth.userId };
  for (const [k, v] of Object.entries(patch.limits ?? {})) $set[`limits.${k}`] = v;
  for (const [k, v] of Object.entries(patch.features ?? {})) $set[`features.${k}`] = v;
  if (patch.notes !== undefined) $set.notes = patch.notes ?? null;

  let saved: any;
  for (let attempt = 0; ; attempt++) {
    try {
      saved = await TenantConfig.findOneAndUpdate({ collegeId }, { $set, $setOnInsert: { collegeId } }, { upsert: true, new: true, runValidators: true });
      break;
    } catch (err: any) {
      if (err?.code === 11000 && attempt < 2) continue; // two first-time saves raced on the upsert
      throw err;
    }
  }
  const after = toView(collegeId, saved);
  await recordAudit({
    req, collegeId, action: 'tenant.config.update', entityType: 'TenantConfig', entityId: String(saved._id),
    metadata: { college: college.name, before: { limits: before.limits, features: before.features, notes: before.notes }, after: { limits: after.limits, features: after.features, notes: after.notes } },
  });
  return after;
}
