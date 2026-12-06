import { College } from '../../models';
import { AppError } from '../../utils/errors';

interface AccountLike {
  status: string;
  role: string;
  collegeId?: unknown;
}

/** Throws unless the account (and its college) is currently allowed to use the platform. */
export async function assertAccountUsable(user: AccountLike): Promise<void> {
  if (user.status === 'pending_approval') {
    throw new AppError(403, 'ACCOUNT_PENDING', 'Your account is awaiting approval');
  }
  if (user.status === 'deactivated') {
    throw new AppError(403, 'ACCOUNT_DEACTIVATED', 'Your account has been deactivated');
  }
  if (user.status !== 'active') {
    throw new AppError(403, 'ACCOUNT_SUSPENDED', 'Your account has been suspended');
  }
  if (user.role !== 'super_admin' && user.collegeId) {
    const college = await College.findById(user.collegeId).select('status').lean();
    if (!college || college.status !== 'active') {
      throw new AppError(403, 'COLLEGE_INACTIVE', 'Your college is not currently active on CampusX');
    }
  }
}
