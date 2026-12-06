import type { Request } from 'express';
import type { FilterQuery } from 'mongoose';
import { College, User } from '../../models';
import { withTransaction } from '../../config/db';
import type { AuthContext } from '../../types/auth';
import { hashPassword } from '../../utils/password';
import { Errors } from '../../utils/errors';
import { assertCollegeAccess, isPlatformAdmin } from '../../utils/tenant';
import { escapeRegex } from '../../utils/validation';
import { buildMeta } from '../../utils/response';
import { toSkip } from '../../utils/pagination';
import { sendMail } from '../../utils/mailer';
import { recordAudit } from '../audit/audit.service';

export async function applyForCollege(
  input: { college: Record<string, any>; admin: { name: string; email: string; password: string } },
  req: Request,
) {
  if (await User.exists({ email: input.admin.email })) throw Errors.conflict('An account with this email already exists', 'EMAIL_TAKEN');
  const passwordHash = await hashPassword(input.admin.password);

  return withTransaction(async (session) => {
    const [college] = await College.create([{ ...input.college, status: 'pending' }], { session });
    const [admin] = await User.create(
      [{ name: input.admin.name, email: input.admin.email, passwordHash, role: 'college_admin', status: 'pending_approval', collegeId: college!._id }],
      { session },
    );
    college!.adminUserId = admin!._id;
    await college!.save({ session });
    await recordAudit({
      req,
      actor: { userId: admin!.id, role: 'college_admin', email: admin!.email },
      collegeId: college!.id,
      action: 'college.apply',
      entityType: 'College',
      entityId: college!.id,
      metadata: { name: college!.name, code: college!.code },
      session,
    });
    return { college: college!, admin: admin! };
  });
}

export async function listPublicColleges(q: { page: number; limit: number; search?: string }) {
  const filter: FilterQuery<unknown> = { status: 'active' };
  if (q.search) {
    const rx = new RegExp(escapeRegex(q.search), 'i');
    filter.$or = [{ name: rx }, { code: rx }, { 'address.city': rx }];
  }
  const [items, total] = await Promise.all([
    College.find(filter)
      .select('name code type address.city address.state logoUrl website')
      .sort({ name: 1 })
      .collation({ locale: 'en', strength: 2 })
      .skip(toSkip(q))
      .limit(q.limit),
    College.countDocuments(filter),
  ]);
  return { items, meta: buildMeta(q.page, q.limit, total) };
}

export async function listColleges(q: { page: number; limit: number; status?: string; search?: string }) {
  const filter: FilterQuery<unknown> = {};
  if (q.status) filter.status = q.status;
  if (q.search) {
    const rx = new RegExp(escapeRegex(q.search), 'i');
    filter.$or = [{ name: rx }, { code: rx }, { 'address.city': rx }];
  }
  const [items, total] = await Promise.all([
    College.find(filter).sort({ createdAt: -1 }).skip(toSkip(q)).limit(q.limit).populate('adminUserId', 'name email status'),
    College.countDocuments(filter),
  ]);
  return { items, meta: buildMeta(q.page, q.limit, total) };
}

export async function getCollege(auth: AuthContext, id: string) {
  const college = await College.findById(id).populate('adminUserId', 'name email status');
  if (!college) throw Errors.notFound();
  assertCollegeAccess(auth, college.id); // other tenants' colleges look like they do not exist
  return college;
}

export async function updateCollege(auth: AuthContext, id: string, patch: Record<string, any>, req: Request) {
  const college = await College.findById(id);
  if (!college) throw Errors.notFound();
  assertCollegeAccess(auth, college.id);

  if (!isPlatformAdmin(auth) && ('name' in patch || 'code' in patch)) {
    throw Errors.forbidden('Only a platform administrator can change the college name or code');
  }
  const before = college.toJSON();
  college.set(patch);
  await college.save();
  await recordAudit({
    req,
    collegeId: college.id,
    action: 'college.update',
    entityType: 'College',
    entityId: college.id,
    metadata: { fields: Object.keys(patch), before: Object.fromEntries(Object.keys(patch).map((k) => [k, (before as any)[k]])) },
  });
  return college;
}

type ReviewAction = 'approve' | 'reject' | 'suspend' | 'reactivate';
const TRANSITIONS: Record<ReviewAction, { from: string; to: string; reasonRequired: boolean; adminStatus?: { from: string; to: string } }> = {
  approve: { from: 'pending', to: 'active', reasonRequired: false, adminStatus: { from: 'pending_approval', to: 'active' } },
  reject: { from: 'pending', to: 'rejected', reasonRequired: true, adminStatus: { from: 'pending_approval', to: 'deactivated' } },
  suspend: { from: 'active', to: 'suspended', reasonRequired: true },
  reactivate: { from: 'suspended', to: 'active', reasonRequired: false },
};

export async function reviewCollege(auth: AuthContext, id: string, action: ReviewAction, reason: string | undefined, req: Request) {
  const t = TRANSITIONS[action];
  if (t.reasonRequired && !reason) throw Errors.badRequest(`A reason is required to ${action} a college`);

  const college = await withTransaction(async (session) => {
    // The status in the filter makes the transition atomic: two concurrent reviews cannot both succeed.
    const updated = await College.findOneAndUpdate(
      { _id: id, status: t.from },
      { $set: { status: t.to, statusReason: reason ?? null, reviewedBy: auth.userId, reviewedAt: new Date() } },
      { new: true, session },
    );
    if (!updated) {
      const exists = await College.exists({ _id: id }).session(session);
      if (!exists) throw Errors.notFound();
      throw Errors.conflict(`A college cannot be ${action}d from its current status`, 'INVALID_TRANSITION');
    }
    if (t.adminStatus && updated.adminUserId) {
      await User.updateOne({ _id: updated.adminUserId, status: t.adminStatus.from }, { $set: { status: t.adminStatus.to } }, { session });
    }
    await recordAudit({
      req,
      collegeId: updated.id,
      action: `college.${action}`,
      entityType: 'College',
      entityId: updated.id,
      metadata: { from: t.from, to: t.to, reason },
      session,
    });
    return updated;
  });

  if (action === 'approve' || action === 'reject') {
    const admin = college.adminUserId ? await User.findById(college.adminUserId).select('name email') : null;
    if (admin) {
      await sendMail({
        to: admin.email,
        subject: action === 'approve' ? `${college.name} is now live on CampusX` : `Your CampusX application for ${college.name}`,
        text:
          action === 'approve'
            ? `Hi ${admin.name},\n\nYour college application has been approved. You can now sign in and set up departments and staff.`
            : `Hi ${admin.name},\n\nYour college application was not approved.\nReason: ${reason}`,
      });
    }
  }
  return college;
}
