import type { Role } from '@campusx/shared';

/** Authoritative identity of the caller, loaded from the database on every request. */
export interface AuthContext {
  userId: string;
  role: Role;
  collegeId: string | null;
  departmentId: string | null;
  email: string;
  name: string;
}
