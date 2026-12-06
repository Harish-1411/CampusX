import { z } from 'zod';
import { validatePasswordStrength } from '@campusx/shared';

export const objectId = z.string().regex(/^[a-fA-F0-9]{24}$/, 'Invalid id');

export const emailField = z.string().trim().toLowerCase().email('Invalid email address').max(254);

export const passwordField = z
  .string()
  .max(128)
  .superRefine((value, ctx) => {
    const problem = validatePasswordStrength(value);
    if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
  });

export const pageQuery = {
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};

export const searchField = z.string().trim().max(100).optional();

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const optionalUrl = (hostSuffix?: string) =>
  z
    .string()
    .trim()
    .max(300)
    .url()
    .refine((u) => /^https?:\/\//i.test(u), 'URL must start with http:// or https://')
    .refine((u) => !hostSuffix || new URL(u).hostname.toLowerCase().endsWith(hostSuffix), `URL must be on ${hostSuffix}`);
