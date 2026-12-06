import { withLimit } from '../tenants/tenant.limits';
import type { Request } from 'express';
import type { FilterQuery } from 'mongoose';
import { ASSIGNABLE_ROLES, type Role } from '@campusx/shared';
import { College, Department, User, type UserDoc } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { hashPassword } from '../../utils/password';
import { randomToken } from '../../utils/crypto';
import { findScopedById, isPlatformAdmin, scopeFilter } from '../../utils/tenant';
import { escapeRegex } from '../../utils/validation';
import { buildMeta } from '../../utils/response';
import { toSkip } from '../../utils/pagination';
import { recordAudit } from '../audit/audit.service';
import { sendPasswordSetupEmail } from '../auth/auth.service';

async function assertDepartmentInCollege(collegeId: string | null, departmentId?: string | null) {
  if (!departmentId) return;
  if (!collegeId) throw Errors.badRequest('A department requires a college');
  const dept = await Department.findOne({ _id: departmentId, collegeId, isActive: true }).select('_id').lean();
  if (!dept) throw Errors.badRequest('The selected department does not belong to this college');
}

export async function createUser(
  actor: AuthContext,
  input: { name: string; email: string; role: Role; collegeId?: string; departmentId?: string; password?: string },
  req: Request,
) {
  // Privilege-escalation guard: an actor may only create roles listed for them in ASSIGNABLE_ROLES.
  if (!ASSIGNABLE_ROLES[actor.role].includes(input.role)) {
    await recordAudit({ req, action: 'user.create', outcome: 'denied', metadata: { attemptedRole: input.role } });
    throw Errors.forbidden('You cannot create users with this role');
  }

  let collegeId: string | null;
  if (isPlatformAdmin(actor)) {
    if (input.role === 'super_admin') {
      if (input.collegeId) throw Errors.badRequest('Super admins cannot belong to a college');
      collegeId = null;
    } else {
      if (!input.collegeId) throw Errors.badRequest('collegeId is required');
      const college = await College.findOne({ _id: input.collegeId, status: 'active' }).select('_id').lean();
      if (!college) throw Errors.badRequest('The selected college is not active');
      collegeId = input.collegeId;
    }
  } else {
    if (input.collegeId) throw Errors.badRequest('collegeId must not be supplied; users are created in your own college');
    collegeId = actor.collegeId;
  }
  await assertDepartmentInCollege(collegeId, input.departmentId);
  if (await User.exists({ email: input.email })) throw Errors.conflict('An account with this email already exists', 'EMAIL_TAKEN');

  const passwordHash = await hashPassword(input.password ?? randomToken(32));
  // Slice 8: the college's people limit (if one is set) is checked atomically with the insert.
  const user = await withLimit(collegeId, 'maxUsers', async (session) => (await User.create([{
    name: input.name,
    email: input.email,
    role: input.role,
    status: 'active',
    collegeId,
    departmentId: input.departmentId ?? null,
    // Without an explicit password, store an unguessable value; the user sets theirs via the e-mailed link.
    passwordHash,
  }], { session }))[0]!);
  if (!input.password) await sendPasswordSetupEmail(user, 'invite');

  await recordAudit({
    req,
    collegeId,
    action: 'user.create',
    entityType: 'User',
    entityId: user.id,
    metadata: { role: user.role, email: user.email, invited: !input.password },
  });
  return user;
}

export async function listUsers(
  auth: AuthContext,
  q: { page: number; limit: number; role?: string; status?: string; departmentId?: string; search?: string; collegeId?: string },
) {
  const filter: FilterQuery<unknown> = {};
  if (q.role) filter.role = q.role;
  if (q.status) filter.status = q.status;
  if (q.departmentId) filter.departmentId = q.departmentId;
  if (q.search) {
    const rx = new RegExp(escapeRegex(q.search), 'i');
    filter.$or = [{ name: rx }, { email: rx }, { rollNumber: rx }];
  }
  const scoped = scopeFilter(auth, filter, { narrowTo: q.collegeId });
  const [items, total] = await Promise.all([
    User.find(scoped).sort({ createdAt: -1 }).skip(toSkip(q)).limit(q.limit).populate('departmentId', 'name code').populate('collegeId', 'name code'),
    User.countDocuments(scoped),
  ]);
  return { items, meta: buildMeta(q.page, q.limit, total) };
}

export const getUser = (auth: AuthContext, id: string) => findScopedById(User, id, auth);

export async function adminUpdateUser(auth: AuthContext, id: string, patch: Record<string, any>, req: Request) {
  const user = await findScopedById(User, id, auth);
  assertCanManage(auth, user);
  if (patch.departmentId) await assertDepartmentInCollege(user.collegeId ? String(user.collegeId) : null, patch.departmentId);
  user.set(patch);
  await user.save();
  await recordAudit({ req, collegeId: user.collegeId ? String(user.collegeId) : null, action: 'user.update', entityType: 'User', entityId: user.id, metadata: { fields: Object.keys(patch) } });
  return user;
}

/** Self-service profile update. Role, college, status and points are structurally impossible to set here. */
export async function updateOwnProfile(auth: AuthContext, patch: Record<string, any>, req: Request) {
  const user = await User.findById(auth.userId);
  if (!user) throw Errors.unauthorized();
  if (patch.departmentId) await assertDepartmentInCollege(user.collegeId ? String(user.collegeId) : null, patch.departmentId);
  user.set(patch);
  await user.save();
  await recordAudit({ req, action: 'user.profile_update', entityType: 'User', entityId: user.id, metadata: { fields: Object.keys(patch) } });
  return user;
}

/** A manager may only act on roles they are allowed to assign, and never on themselves. */
function assertCanManage(actor: AuthContext, target: UserDoc) {
  if (target.id === actor.userId) throw Errors.badRequest('You cannot perform this action on your own account');
  if (!ASSIGNABLE_ROLES[actor.role].includes(target.role as Role)) {
    throw Errors.forbidden('You cannot manage a user with this role');
  }
}

export async function changeRole(auth: AuthContext, id: string, newRole: Role, req: Request) {
  const user = await findScopedById(User, id, auth);
  assertCanManage(auth, user);
  if (user.role === 'super_admin' || newRole === 'super_admin') {
    throw Errors.badRequest('Super admin roles cannot be changed through this endpoint');
  }
  if (!ASSIGNABLE_ROLES[auth.role].includes(newRole)) {
    await recordAudit({ req, collegeId: user.collegeId ? String(user.collegeId) : null, action: 'user.role_change', outcome: 'denied', entityType: 'User', entityId: user.id, metadata: { attemptedRole: newRole } });
    throw Errors.forbidden('You cannot assign this role');
  }
  const previous = user.role;
  user.role = newRole;
  user.tokenVersion += 1; // force re-authentication so the new role is picked up cleanly
  user.refreshTokens = [] as any;
  await user.save();
  await recordAudit({ req, collegeId: user.collegeId ? String(user.collegeId) : null, action: 'user.role_change', entityType: 'User', entityId: user.id, metadata: { from: previous, to: newRole } });
  return user;
}

export async function suspendUser(auth: AuthContext, id: string, reason: string | undefined, req: Request) {
  const user = await findScopedById(User, id, auth);
  assertCanManage(auth, user);
  if (user.status === 'suspended') throw Errors.conflict('This user is already suspended', 'INVALID_TRANSITION');
  user.status = 'suspended';
  user.tokenVersion += 1; // kills all existing access tokens immediately
  user.refreshTokens = [] as any;
  await user.save();
  await recordAudit({ req, collegeId: user.collegeId ? String(user.collegeId) : null, action: 'user.suspend', entityType: 'User', entityId: user.id, metadata: { reason } });
  return user;
}

export async function reactivateUser(auth: AuthContext, id: string, req: Request) {
  const user = await findScopedById(User, id, auth);
  assertCanManage(auth, user);
  if (user.status !== 'suspended') throw Errors.conflict('Only suspended users can be reactivated', 'INVALID_TRANSITION');
  user.status = 'active';
  await user.save();
  await recordAudit({ req, collegeId: user.collegeId ? String(user.collegeId) : null, action: 'user.reactivate', entityType: 'User', entityId: user.id });
  return user;
}
