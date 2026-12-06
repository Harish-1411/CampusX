import { z } from 'zod';
import { AUDIT_OUTCOMES } from '@campusx/shared';
import { objectId, pageQuery } from '../../utils/validation';

export const auditQuerySchema = z.object({
  ...pageQuery,
  action: z.string().trim().max(80).optional(),
  /** Slice 7: matches every action that starts with this text, e.g. `certificate.` or `gamification.`. */
  actionPrefix: z.string().trim().regex(/^[a-z][a-z0-9_.]{0,39}$/, 'Invalid action prefix').optional(),
  actorId: objectId.optional(),
  entityType: z.string().trim().max(60).optional(),
  outcome: z.enum(AUDIT_OUTCOMES).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  collegeId: objectId.optional(),
  actor: z.string().trim().min(1).max(100).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  platformOnly: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
}).refine((v) => !v.from || !v.to || v.from <= v.to, { message: '“from” must not be after “to”', path: ['from'] });
