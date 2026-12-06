import { z } from 'zod';
import { CHAT_DELIVERY_MODES, EMAIL_FREQUENCIES, NOTIFICATION_CATEGORIES, PREFERENCE_CATEGORIES } from '@campusx/shared';
import { pageQuery } from '../../utils/validation';

export const listQuery = z.object({
  ...pageQuery,
  unread: z.enum(['true', 'false']).optional(),
  category: z.enum(NOTIFICATION_CATEGORIES).optional(),
});

export const readAllQuery = z.object({ category: z.enum(NOTIFICATION_CATEGORIES).optional() });

const toggle = z.object({ enabled: z.boolean().optional(), email: z.boolean().optional() }).strict();
export const preferencesPatch = z.object({
  categories: z.object(Object.fromEntries(PREFERENCE_CATEGORIES.map((c) => [c, toggle.optional()])) as Record<(typeof PREFERENCE_CATEGORIES)[number], z.ZodOptional<typeof toggle>>).strict().optional(),
  browser: z.object({ enabled: z.boolean().optional(), previews: z.boolean().optional() }).strict().optional(),
  soundEnabled: z.boolean().optional(),
  emailFrequency: z.enum(EMAIL_FREQUENCIES).optional(),
  chatDelivery: z.enum(CHAT_DELIVERY_MODES).optional(),
  privacy: z.object({ showOnlineStatus: z.boolean().optional(), showLastSeen: z.boolean().optional(), readReceipts: z.boolean().optional() }).strict().optional(),
}).strict();
