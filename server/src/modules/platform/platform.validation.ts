import { z } from 'zod';
import { COLLEGE_STATUSES, TENANT_FEATURE_KEYS, TENANT_LIMIT_KEYS, TENANT_LIMIT_MAX } from '@campusx/shared';
import { objectId, pageQuery, searchField } from '../../utils/validation';
import { applySchema } from '../colleges/colleges.validation';

export const idParam = z.object({ id: objectId });
export const tenantsQuery = z.object({ ...pageQuery, status: z.enum(COLLEGE_STATUSES).optional(), search: searchField, sort: z.enum(['name', 'newest']).default('name') });

const limit = z.number().int('Limits must be whole numbers').min(0).max(TENANT_LIMIT_MAX).nullable();
export const configSchema = z
  .object({
    limits: z.object(Object.fromEntries(TENANT_LIMIT_KEYS.map((k) => [k, limit.optional()]))).strict().optional(),
    features: z.object(Object.fromEntries(TENANT_FEATURE_KEYS.map((k) => [k, z.boolean().optional()]))).strict().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v.limits ?? {}).length + Object.keys(v.features ?? {}).length + (v.notes !== undefined ? 1 : 0) > 0, 'Provide at least one setting to change');

export const onboardSchema = z
  .object({
    college: applySchema.shape.college,
    admin: z.object({ name: z.string().trim().min(2).max(100), email: applySchema.shape.admin.shape.email, password: applySchema.shape.admin.shape.password.optional() }).strict(),
    activate: z.boolean().optional(),
    config: configSchema.optional(),
  })
  .strict();
