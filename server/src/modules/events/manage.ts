import type { AuthContext } from '../../types/auth';
import { idOf } from '../../utils/ids';

/** May this person manage this event? A college admin of the owning college, or an organizer assigned to it. (Single source of truth.) */
export function canManage(auth: Pick<AuthContext, 'userId' | 'role' | 'collegeId'>, event: any): boolean {
  if (!auth.collegeId || idOf(event.collegeId) !== auth.collegeId) return false;
  if (auth.role === 'college_admin') return true;
  if (auth.role === 'organizer') {
    return idOf(event.createdBy) === auth.userId || (event.organizerIds ?? []).some((id: unknown) => idOf(id) === auth.userId);
  }
  return false;
}
