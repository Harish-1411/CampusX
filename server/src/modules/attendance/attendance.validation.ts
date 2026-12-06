import { z } from 'zod';
import { REPORT_TYPES, ROSTER_FILTERS, SCAN_MODES } from '@campusx/shared';
import { objectId, pageQuery } from '../../utils/validation';

const date = z.coerce.date();
const reason = z.string().trim().min(5, 'Please give a reason (at least 5 characters)').max(300);
const tz = z.string().trim().max(64).optional();

export const eventParam = z.object({ eventId: objectId });
export const idParam = z.object({ id: objectId });
export const attendanceParam = z.object({ attendanceId: objectId });
export const sessionParam = z.object({ sessionId: objectId });
export const attendeeParam = z.object({ eventId: objectId, registrationId: objectId });

export const issueBody = z.object({ registrationId: objectId.optional(), all: z.boolean().optional(), reason: z.string().trim().max(200).optional() }).strict();
export const revokeBody = z.object({ reason: reason }).strict();

export const scanBody = z.object({
  token: z.string().trim().min(10).max(200),
  mode: z.enum(SCAN_MODES),
  sessionId: objectId.optional(),
  clientScanId: z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/).optional(),
}).strict();

export const manualBody = z.object({ registrationId: objectId, sessionId: objectId.optional(), reason }).strict();

export const correctionBody = z.object({
  reason,
  status: z.enum(['present', 'late', 'absent', 'excused']).optional(),
  checkedInAt: date.optional(),
  checkedOutAt: date.nullable().optional(),
}).strict().refine((b) => b.status !== undefined || b.checkedInAt !== undefined || b.checkedOutAt !== undefined, { message: 'Nothing to change' });

const sessionFields = {
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional(),
  location: z.string().trim().max(160).optional(),
  startAt: date,
  endAt: date,
  checkInOpensAt: date.optional(),
  checkInClosesAt: date.optional(),
  lateThresholdMinutes: z.number().int().min(0).max(600).optional(),
  checkOutOpensAt: date.optional(),
  checkOutClosesAt: date.optional(),
};
export const createSessionBody = z.object(sessionFields).strict();
export const updateSessionBody = z.object({
  ...Object.fromEntries(Object.entries(sessionFields).map(([k, v]) => [k, k.endsWith('At') || k === 'lateThresholdMinutes' ? (v as z.ZodTypeAny).nullable().optional() : (v as z.ZodTypeAny).optional()])),
  status: z.enum(['scheduled', 'open', 'closed']).optional(),
}).strict().refine((b) => Object.keys(b).length > 0, { message: 'Nothing to change' })
  .refine((b: any) => b.startAt !== null && b.endAt !== null && b.title !== null, { message: 'Title, start and end cannot be cleared' });

export const settingsBody = z.object({
  enabled: z.boolean(),
  checkInOpensMinutesBefore: z.number().int().min(0).max(1440),
  lateThresholdMinutes: z.number().int().min(0).max(600),
  checkOutGraceMinutes: z.number().int().min(0).max(1440),
  requireTeamReady: z.boolean(),
}).partial().strict().refine((b) => Object.keys(b).length > 0, { message: 'Nothing to change' });

export const rosterQuery = z.object({
  ...pageQuery,
  limit: z.coerce.number().int().min(1).max(100).default(25),
  sessionId: objectId.optional(),
  state: z.enum(ROSTER_FILTERS).optional(),
  search: z.string().trim().max(100).optional(),
  collegeId: z.union([objectId, z.literal('none')]).optional(),
  departmentId: z.union([objectId, z.literal('none')]).optional(),
});
export const summaryQuery = z.object({ sessionId: objectId.optional(), tz });
export const historyQuery = z.object({ ...pageQuery, limit: z.coerce.number().int().min(1).max(100).default(25), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), tz, sessionId: objectId.optional() });
export const lookupQuery = z.object({ q: z.string().trim().min(2).max(100), sessionId: objectId.optional() });

export const exportQuery = z.object({
  type: z.enum(REPORT_TYPES).default('event'),
  format: z.enum(['csv', 'pdf']).default('csv'),
  sessionId: objectId.optional(),
  registrationId: objectId.optional(),
  tz,
  includeEmail: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
});
export const myExportQuery = z.object({ format: z.enum(['csv', 'pdf']).default('pdf'), tz });
