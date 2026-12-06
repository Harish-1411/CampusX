import mongoose, { type FilterQuery, type Model } from 'mongoose';
import type { AuthContext } from '../types/auth';
import { Errors } from './errors';

/**
 * Multi-tenant helpers. Every college-owned collection stores `collegeId`.
 * The tenant is ALWAYS derived from the authenticated user loaded from the database,
 * never from request bodies, query strings or JWT claims.
 */

export const isPlatformAdmin = (auth: AuthContext) => auth.role === 'super_admin';

/** Returns the caller's tenant id, or throws if the caller is not bound to a college. */
export function requireTenant(auth: AuthContext): string {
  if (!auth.collegeId) throw Errors.forbidden('This action requires membership of a college');
  return auth.collegeId;
}

/**
 * Applies tenant isolation to a MongoDB filter. For non-platform users the `collegeId`
 * condition is written LAST so a caller-supplied value can never override it.
 * Platform admins may optionally narrow to one college.
 */
export function scopeFilter<T = any>(
  auth: AuthContext,
  filter: FilterQuery<T> = {},
  options: { collegeField?: string; narrowTo?: string | null } = {},
): FilterQuery<T> {
  const field = options.collegeField ?? 'collegeId';
  if (isPlatformAdmin(auth)) {
    return options.narrowTo
      ? ({ ...filter, [field]: new mongoose.Types.ObjectId(options.narrowTo) } as FilterQuery<T>)
      : ({ ...filter } as FilterQuery<T>);
  }
  const tenant = requireTenant(auth);
  return { ...filter, [field]: new mongoose.Types.ObjectId(tenant) } as FilterQuery<T>;
}

/** Throws 404 (not 403) so the existence of other tenants' records is never revealed. */
export function assertCollegeAccess(auth: AuthContext, collegeId: unknown): void {
  if (isPlatformAdmin(auth)) return;
  if (!auth.collegeId || String(collegeId) !== auth.collegeId) throw Errors.notFound();
}

/** Loads one tenant-owned document by id, applying tenant isolation. Resolves to 404 when not visible. */
export async function findScopedById<T>(model: Model<T>, id: string, auth: AuthContext, extra: FilterQuery<T> = {}) {
  if (!mongoose.isValidObjectId(id)) throw Errors.notFound();
  const doc = await model.findOne(scopeFilter<T>(auth, { ...extra, _id: id } as FilterQuery<T>));
  if (!doc) throw Errors.notFound();
  return doc;
}
