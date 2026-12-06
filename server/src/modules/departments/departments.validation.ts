import { z } from 'zod';
import { objectId, pageQuery, searchField } from '../../utils/validation';

const code = z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,12}$/, 'Code must be 2-12 letters, digits or hyphens');

// NOTE: no collegeId field exists — the tenant always comes from the authenticated user.
export const createDepartmentSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    code,
    description: z.string().trim().max(500).optional(),
    hodUserId: objectId.nullable().optional(),
  })
  .strict();

export const updateDepartmentSchema = createDepartmentSchema
  .partial()
  .extend({ isActive: z.boolean().optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update');

export const listDepartmentsQuery = z.object({
  ...pageQuery,
  search: searchField,
  isActive: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  collegeId: objectId.optional(), // honoured for platform admins only
});

export const idParam = z.object({ id: objectId });
