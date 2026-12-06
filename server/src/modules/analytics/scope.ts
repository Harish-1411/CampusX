import mongoose from 'mongoose';
import { EVENT_CATEGORIES } from '@campusx/shared';
import { College, Department, Event } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';

const oid = (v: unknown) => new mongoose.Types.ObjectId(String(v));

/**
 * What an analytics request may look at. Resolved on the server from the authenticated user: a college administrator is ALWAYS
 * pinned to their own college whatever the request says, and a platform administrator sees everything unless they narrow to one college.
 */
export interface Scope {
  platform: boolean;
  /** Null only for a platform administrator who has not narrowed to a college. */
  collegeId: mongoose.Types.ObjectId | null;
  departmentId: mongoose.Types.ObjectId | null;
  eventId: mongoose.Types.ObjectId | null;
  category: string | null;
  /** Stable text identifying this exact scope (used as part of cache keys). */
  key: string;
}

export interface ScopeQuery { collegeId?: string; departmentId?: string; eventId?: string; category?: string }

export async function resolveScope(auth: AuthContext, q: ScopeQuery): Promise<Scope> {
  const platform = auth.role === 'super_admin';
  let collegeId: mongoose.Types.ObjectId | null = null;

  if (platform) {
    if (q.collegeId) {
      if (!(await College.exists({ _id: q.collegeId }))) throw Errors.notFound('College not found');
      collegeId = oid(q.collegeId);
    }
  } else {
    if (!auth.collegeId) throw Errors.forbidden('Your account is not attached to a college.');
    // The client may name its own college (harmless) but never another one; another tenant simply "does not exist".
    if (q.collegeId && q.collegeId !== auth.collegeId) throw Errors.notFound('College not found');
    collegeId = oid(auth.collegeId);
  }

  let departmentId: mongoose.Types.ObjectId | null = null;
  if (q.departmentId) {
    if (!collegeId) throw Errors.badRequest('Choose a college before filtering by department');
    if (!(await Department.exists({ _id: q.departmentId, collegeId }))) throw Errors.notFound('Department not found');
    departmentId = oid(q.departmentId);
  }

  let eventId: mongoose.Types.ObjectId | null = null;
  if (q.eventId) {
    if (!(await Event.exists({ _id: q.eventId, ...(collegeId ? { collegeId } : {}) }))) throw Errors.notFound('Event not found');
    eventId = oid(q.eventId);
  }

  if (q.category && !(EVENT_CATEGORIES as readonly string[]).includes(q.category)) throw Errors.badRequest('Unknown event category');

  const key = JSON.stringify([platform, collegeId?.toString() ?? null, departmentId?.toString() ?? null, eventId?.toString() ?? null, q.category ?? null]);
  return { platform, collegeId, departmentId, eventId, category: q.category ?? null, key };
}

/** `{ collegeId }` for a single-college scope, `{}` for platform-wide. Always spread FIRST so nothing can override it. */
export const collegeFilter = (s: Scope, field = 'collegeId') => (s.collegeId ? { [field]: s.collegeId } : {});

/** Pipeline stages restricting rows to students of the scoped department (the `userId`-like field names the student). No-ops without a department filter. */
export function studentDeptStages(s: Scope, userField = 'userId'): any[] {
  if (!s.departmentId) return [];
  return [
    { $lookup: { from: 'users', localField: userField, foreignField: '_id', pipeline: [{ $match: { departmentId: s.departmentId } }, { $project: { _id: 1 } }], as: '_dept' } },
    { $match: { '_dept.0': { $exists: true } } },
    { $project: { _dept: 0 } },
  ];
}

/** Match for events themselves (event-level facts use the ORGANISING department). */
export const eventMatch = (s: Scope, opts: { organisingDepartment?: boolean } = {}) => ({
  ...collegeFilter(s),
  ...(s.departmentId && opts.organisingDepartment !== false ? { departmentId: s.departmentId } : {}),
  ...(s.eventId ? { _id: s.eventId } : {}),
  ...(s.category ? { category: s.category } : {}),
});

/** Registration / attendance / certificate rows restricted to the selected event (or to events of the selected category). */
export async function eventIdFilter(s: Scope, field = 'eventId'): Promise<Record<string, unknown>> {
  if (s.eventId) return { [field]: s.eventId };
  if (s.category) {
    const ids = await Event.find({ ...collegeFilter(s), category: s.category }).select('_id').limit(5000).lean();
    return { [field]: { $in: ids.map((e) => e._id) } };
  }
  return {};
}
