import { z } from 'zod';
import { COLLEGE_STATUSES, COLLEGE_TYPES } from '@campusx/shared';
import { emailField, objectId, optionalUrl, pageQuery, passwordField, searchField } from '../../utils/validation';

const text = (max: number) => z.string().trim().min(1).max(max);

const address = z
  .object({ line1: text(200), city: text(80), state: text(80), country: text(80), postalCode: text(12) })
  .partial()
  .strict();

const profileFields = {
  type: z.enum(COLLEGE_TYPES),
  website: optionalUrl(),
  logoUrl: optionalUrl(),
  emailDomain: z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, 'Enter a valid domain, e.g. college.edu'),
  address,
  contactEmail: emailField,
  contactPhone: text(20),
  signatoryName: text(100),
  signatoryTitle: text(100),
};

const collegeCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9-]{2,12}$/, 'Code must be 2-12 letters, digits or hyphens');

export const applySchema = z
  .object({
    college: z
      .object({ name: z.string().trim().min(3).max(150), code: collegeCode, ...profileFields })
      .partial({ type: true, website: true, logoUrl: true, emailDomain: true, address: true, contactEmail: true, contactPhone: true, signatoryName: true, signatoryTitle: true })
      .strict(),
    admin: z.object({ name: z.string().trim().min(2).max(100), email: emailField, password: passwordField }).strict(),
  })
  .strict();

// `name` and `code` can only be changed by a platform admin (enforced again in the service).
export const updateCollegeSchema = z
  .object({ name: z.string().trim().min(3).max(150), code: collegeCode, ...profileFields })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update');

export const reviewSchema = z.object({ reason: z.string().trim().min(3).max(500).optional() }).strict();

export const idParam = z.object({ id: objectId });

export const listCollegesQuery = z.object({
  ...pageQuery,
  status: z.enum(COLLEGE_STATUSES).optional(),
  search: searchField,
});

export const publicCollegesQuery = z.object({ ...pageQuery, search: searchField });
