import { idOf } from '../../utils/ids';

export interface EligibilityViewer {
  role: string;
  collegeId: string | null;
}

export type Eligibility = { ok: true } | { ok: false; code: string; message: string };

/** Structural type: satisfied by both Mongoose documents and plain objects. */
interface EligibilityEvent {
  status?: string | null;
  visibility?: string | null;
  collegeId?: unknown;
  registrationOpensAt?: Date | null;
  registrationClosesAt?: Date | null;
  allowExternalColleges?: boolean | null;
  eligibleCollegeIds?: unknown[] | null;
}

/**
 * The single source of truth for "may this person register for this event right now?".
 * Used by the public event page (to show the button state) AND by every write path
 * (individual registration, team creation, joining, accepting an invitation).
 *
 * College rule: the organising college's own students are always eligible. Everyone else is eligible when
 *  - the event lists specific colleges and theirs is one of them, or
 *  - the event lists none and allows external colleges (this includes students without a college).
 * Private events are restricted to the organising college.
 */
export function checkEligibility(event: EligibilityEvent, viewer: EligibilityViewer | null | undefined, now = new Date()): Eligibility {
  if (!viewer) return { ok: false, code: 'LOGIN_REQUIRED', message: 'Sign in to register for this event' };
  if (viewer.role !== 'student') return { ok: false, code: 'NOT_A_STUDENT', message: 'Only student accounts can register for events' };

  if (event.status !== 'registration_open') {
    return { ok: false, code: 'REGISTRATION_NOT_OPEN', message: 'Registration is not open for this event' };
  }
  if (!event.registrationOpensAt || now < event.registrationOpensAt) {
    return { ok: false, code: 'REGISTRATION_NOT_STARTED', message: 'Registration has not started yet' };
  }
  if (!event.registrationClosesAt || now > event.registrationClosesAt) {
    return { ok: false, code: 'REGISTRATION_CLOSED', message: 'Registration has closed' };
  }

  const own = !!viewer.collegeId && idOf(viewer.collegeId) === idOf(event.collegeId);
  if (own) return { ok: true };
  if (event.visibility === 'private') {
    return { ok: false, code: 'NOT_ELIGIBLE', message: 'This event is only open to students of the organising college' };
  }
  const listed = (event.eligibleCollegeIds ?? []).map(idOf);
  const allowed = listed.length > 0 ? !!viewer.collegeId && listed.includes(idOf(viewer.collegeId)) : !!event.allowExternalColleges;
  if (!allowed) {
    return { ok: false, code: 'NOT_ELIGIBLE', message: 'Students of your college are not eligible for this event' };
  }
  return { ok: true };
}
