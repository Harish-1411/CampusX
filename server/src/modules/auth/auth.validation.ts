import { z } from 'zod';
import { emailField, objectId, passwordField } from '../../utils/validation';

const name = z.string().trim().min(2, 'Name must be at least 2 characters').max(100);

// `.strict()` rejects unknown keys, so clients can never smuggle `role`, `status`, `collegeId` overrides etc.
export const registerSchema = z
  .object({
    name,
    email: emailField,
    password: passwordField,
    collegeId: objectId.optional(),
    departmentId: objectId.optional(),
  })
  .strict();

export const loginSchema = z.object({ email: emailField, password: z.string().min(1).max(128) }).strict();

export const changePasswordSchema = z
  .object({ currentPassword: z.string().min(1).max(128), newPassword: passwordField })
  .strict();

export const forgotPasswordSchema = z.object({ email: emailField }).strict();

export const resetPasswordSchema = z
  .object({ token: z.string().min(20).max(200), newPassword: passwordField })
  .strict();

export const bootstrapSchema = z.object({ name, email: emailField, password: passwordField }).strict();
