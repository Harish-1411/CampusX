import type { Request } from 'express';
import type { FilterQuery } from 'mongoose';
import { Department, User } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { findScopedById, requireTenant, scopeFilter } from '../../utils/tenant';
import { escapeRegex } from '../../utils/validation';
import { buildMeta } from '../../utils/response';
import { toSkip } from '../../utils/pagination';
import { recordAudit } from '../audit/audit.service';

async function assertValidHod(collegeId: string, hodUserId?: string | null) {
  if (!hodUserId) return;
  const user = await User.findOne({ _id: hodUserId, collegeId, role: { $in: ['college_admin', 'organizer'] }, status: 'active' }).select('_id').lean();
  if (!user) throw Errors.badRequest('The head of department must be an active staff member of this college');
}

export async function createDepartment(auth: AuthContext, input: { name: string; code: string; description?: string; hodUserId?: string | null }, req: Request) {
  const collegeId = requireTenant(auth);
  await assertValidHod(collegeId, input.hodUserId);
  const dept = await Department.create({ ...input, collegeId });
  await recordAudit({ req, collegeId, action: 'department.create', entityType: 'Department', entityId: dept.id, metadata: { name: dept.name, code: dept.code } });
  return dept;
}

export async function listDepartments(auth: AuthContext, q: { page: number; limit: number; search?: string; isActive?: boolean; collegeId?: string }) {
  const filter: FilterQuery<unknown> = {};
  if (q.isActive !== undefined) filter.isActive = q.isActive;
  if (q.search) {
    const rx = new RegExp(escapeRegex(q.search), 'i');
    filter.$or = [{ name: rx }, { code: rx }];
  }
  const scoped = scopeFilter(auth, filter, { narrowTo: q.collegeId });
  const [items, total] = await Promise.all([
    Department.find(scoped).sort({ name: 1 }).collation({ locale: 'en', strength: 2 }).skip(toSkip(q)).limit(q.limit).populate('hodUserId', 'name email'),
    Department.countDocuments(scoped),
  ]);
  return { items, meta: buildMeta(q.page, q.limit, total) };
}

export async function getDepartment(auth: AuthContext, id: string) {
  const dept = await findScopedById(Department, id, auth);
  return dept.populate('hodUserId', 'name email');
}

export async function updateDepartment(auth: AuthContext, id: string, patch: Record<string, any>, req: Request) {
  const dept = await findScopedById(Department, id, auth);
  if (patch.hodUserId !== undefined) await assertValidHod(String(dept.collegeId), patch.hodUserId);
  dept.set(patch);
  await dept.save();
  await recordAudit({ req, collegeId: String(dept.collegeId), action: 'department.update', entityType: 'Department', entityId: dept.id, metadata: { fields: Object.keys(patch) } });
  return dept;
}

/** Departments are archived rather than deleted so historical events and achievements keep their reference. */
export async function archiveDepartment(auth: AuthContext, id: string, req: Request) {
  const dept = await findScopedById(Department, id, auth);
  dept.isActive = false;
  await dept.save();
  await recordAudit({ req, collegeId: String(dept.collegeId), action: 'department.archive', entityType: 'Department', entityId: dept.id });
  return dept;
}
