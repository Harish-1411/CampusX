import { z } from 'zod';
import { ROLES, USER_STATUSES } from '@campusx/shared';
import { emailField, objectId, optionalUrl, pageQuery, passwordField, searchField } from '../../utils/validation';

const name = z.string().trim().min(2).max(100);
const list = z.array(z.string().trim().min(1).max(40)).max(20);

export const createUserSchema = z
  .object({
    name,
    email: emailField,
    role: z.enum(ROLES),
    /** Platform admins must say which college a new user belongs to; college admins must omit it. */
    collegeId: objectId.optional(),
    departmentId: objectId.optional(),
    /** Optional. When omitted the user receives an e-mail to set their own password. */
    password: passwordField.optional(),
  })
  .strict();

export const adminUpdateUserSchema = z
  .object({
    name: name.optional(),
    phone: z.string().trim().max(20).optional(),
    rollNumber: z.string().trim().max(40).optional(),
    yearOfStudy: z.number().int().min(1).max(6).optional(),
    departmentId: objectId.nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update');

export const updateProfileSchema = z
  .object({
    name: name.optional(),
    phone: z.string().trim().max(20).optional(),
    bio: z.string().trim().max(500).optional(),
    skills: list.optional(),
    interests: list.optional(),
    githubUrl: optionalUrl('github.com').optional(),
    linkedinUrl: optionalUrl('linkedin.com').optional(),
    profileVisibility: z.enum(['private', 'public']).optional(),
    departmentId: objectId.nullable().optional(),
    rollNumber: z.string().trim().max(40).optional(),
    yearOfStudy: z.number().int().min(1).max(6).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update');

export const changeRoleSchema = z.object({ role: z.enum(ROLES) }).strict();
export const statusReasonSchema = z.object({ reason: z.string().trim().max(300).optional() }).strict();
export const idParam = z.object({ id: objectId });

export const listUsersQuery = z.object({
  ...pageQuery,
  role: z.enum(ROLES).optional(),
  status: z.enum(USER_STATUSES).optional(),
  departmentId: objectId.optional(),
  search: searchField,
  collegeId: objectId.optional(), // honoured for platform admins only
});
