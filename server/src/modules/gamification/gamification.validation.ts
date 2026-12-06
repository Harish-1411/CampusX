import { z } from 'zod';
import { BADGE_ICONS, BADGE_METRICS, LEADERBOARD_PERIODS, LEADERBOARD_VISIBILITY, MAX_POINTS_PER_AWARD, POINT_RULE_KEYS } from '@campusx/shared';
import { objectId, pageQuery } from '../../utils/validation';

export const ruleParam = z.object({ key: z.enum(POINT_RULE_KEYS) });
export const idParam = z.object({ id: objectId });
export const eventParam = z.object({ eventId: objectId });

export const ruleBody = z.object({
  points: z.number().int().min(0).max(MAX_POINTS_PER_AWARD).optional(),
  active: z.boolean().optional(),
  maxPerUser: z.number().int().min(1).max(1000).nullable().optional(),
}).strict().refine((b) => Object.keys(b).length > 0, { message: 'Nothing to change' });

const criteria = z.object({
  metric: z.enum(BADGE_METRICS),
  threshold: z.number().int().min(1).max(100_000),
  ruleKey: z.enum(POINT_RULE_KEYS).optional(),
}).strict().superRefine((c, ctx) => {
  if (c.metric === 'activity_count' && !c.ruleKey) ctx.addIssue({ code: 'custom', path: ['ruleKey'], message: 'Choose which activity is counted' });
  if (c.metric !== 'activity_count' && c.ruleKey) ctx.addIssue({ code: 'custom', path: ['ruleKey'], message: 'Only “completed activities” badges use an activity' });
});

export const badgeCreate = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().min(3).max(240),
  icon: z.enum(BADGE_ICONS).optional(),
  criteria,
  active: z.boolean().optional(),
}).strict();
export const badgeUpdate = badgeCreate.partial().strict().refine((b) => Object.keys(b).length > 0, { message: 'Nothing to change' });
export const badgeListQuery = z.object({ all: z.enum(['true', 'false']).optional().transform((v) => v === 'true') });

export const historyQuery = z.object({ ...pageQuery, kind: z.enum(['points', 'badge']).optional() });
export const awardsQuery = z.object({
  ...pageQuery, kind: z.enum(['points', 'badge']).optional(), ruleKey: z.enum(POINT_RULE_KEYS).optional(), eventId: objectId.optional(),
  userId: objectId.optional(), q: z.string().trim().max(100).optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional(),
});
export const settingsBody = z.object({ leaderboardVisibility: z.enum(LEADERBOARD_VISIBILITY) }).strict();
export const boardQuery = z.object({
  period: z.enum(LEADERBOARD_PERIODS).default('all_time'),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM').optional(),
  eventId: objectId.optional(),
  collegeId: objectId.optional(),
  page: pageQuery.page, limit: z.coerce.number().int().min(1).max(100).default(25),
});
