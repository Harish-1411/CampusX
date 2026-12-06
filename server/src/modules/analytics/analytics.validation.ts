import { z } from 'zod';
import { ANALYTICS_REPORT_TYPES, ANALYTICS_SECTIONS, EVENT_CATEGORIES } from '@campusx/shared';
import { objectId } from '../../utils/validation';
import { dayString, granularitySchema } from './range';

const bool = z.enum(['true', 'false']).optional().transform((v) => v === 'true');

export const filterShape = {
  from: dayString.optional(),
  to: dayString.optional(),
  /** Compare with the equally long period immediately before. */
  compare: bool,
  granularity: granularitySchema.optional(),
  /** Platform administrators only; a college administrator naming another college gets 404. */
  collegeId: objectId.optional(),
  departmentId: objectId.optional(),
  eventId: objectId.optional(),
  category: z.enum(EVENT_CATEGORIES).optional(),
};
export const analyticsQuery = z.object(filterShape);
export const sectionParam = z.object({ section: z.enum(ANALYTICS_SECTIONS) });
export const eventTableQuery = z.object({ ...filterShape, page: z.coerce.number().int().min(1).max(10_000).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) });
export const eventIdParam = z.object({ id: objectId });
export const drilldownQuery = z.object({ collegeId: objectId.optional() });
export const collegesQuery = z.object({
  from: dayString.optional(), to: dayString.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1), limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
});
export const reportQuery = z.object({ ...filterShape, type: z.enum(ANALYTICS_REPORT_TYPES), status: z.string().trim().max(30).optional(), search: z.string().trim().max(100).optional() });
export const meQuery = z.object({ from: dayString.optional(), to: dayString.optional(), granularity: granularitySchema.optional() });
