import { z } from 'zod';
import { CERTIFICATE_STATUSES, ISSUABLE_CERTIFICATE_TYPES, TEMPLATE_PLACEHOLDERS } from '@campusx/shared';
import { objectId, pageQuery } from '../../utils/validation';

const reason = z.string().trim().min(5, 'Please give a reason (at least 5 characters)').max(300);
const type = z.enum(ISSUABLE_CERTIFICATE_TYPES);

export const idParam = z.object({ id: objectId });
export const eventParam = z.object({ eventId: objectId });
export const eventTypeParam = z.object({ eventId: objectId, type });
export const codeParam = z.object({ code: z.string().trim().max(64) });

/** Only the four documented placeholders are allowed, so a typo like {{recepient}} is reported instead of printed. */
const noUnknownPlaceholders = (s: string) => [...s.matchAll(/\{\{([^}]*)\}\}/g)].every((m) => (TEMPLATE_PLACEHOLDERS as readonly string[]).includes(`{{${m[1]}}}`));

export const templateBody = z.object({
  active: z.boolean().optional(),
  title: z.string().trim().min(3).max(100),
  bodyText: z.string().trim().min(10).max(600).refine(noUnknownPlaceholders, `Unknown placeholder. Use only ${TEMPLATE_PLACEHOLDERS.join(', ')}`),
  footerText: z.string().trim().max(200).nullish(),
  signatoryName: z.string().trim().max(100).nullish(),
  signatoryTitle: z.string().trim().max(100).nullish(),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Colour must look like #1d4ed8').optional(),
  eligibility: z.object({
    requireAttendance: z.boolean(),
    minAttendancePercent: z.number().min(0).max(100),
    minSessionsAttended: z.number().int().min(0).max(100),
    includeLate: z.boolean(),
  }).strict(),
  autoIssue: z.boolean().optional(),
}).strict();

export const issueBody = z.object({
  type,
  userIds: z.array(objectId).min(1).max(500).optional(),
  all: z.boolean().optional(),
}).strict().refine((b) => !!b.all !== !!b.userIds, { message: 'Send either userIds or all: true' });

export const revokeBody = z.object({ reason }).strict();

export const listQuery = z.object({
  ...pageQuery,
  eventId: objectId.optional(),
  status: z.enum(CERTIFICATE_STATUSES).optional(),
  type: z.string().trim().max(30).optional(),
  q: z.string().trim().max(100).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  collegeId: objectId.optional(),
});
export const mineQuery = z.object({ ...pageQuery, status: z.enum(CERTIFICATE_STATUSES).optional() });
export const rosterQuery = z.object({ ...pageQuery, type: type.default('participation'), q: z.string().trim().max(100).optional(), filter: z.enum(['all', 'eligible', 'pending', 'issued', 'ineligible']).optional() });
export const reportQuery = z.object({ collegeId: objectId.optional() });
