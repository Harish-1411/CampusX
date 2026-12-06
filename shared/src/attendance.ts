/**
 * Slice 4 — Smart QR attendance. Pure, dependency-free rules shared by the API and the web app.
 * The server is the only authority; the client uses these helpers purely for display.
 */

export const SCAN_MODES = ['check_in', 'check_out'] as const;
export type ScanMode = (typeof SCAN_MODES)[number];

/** Stored status of an attendance record. "Late" is a flavour of present; "checked out" is derived from `checkedOutAt`. */
export const RECORD_STATUSES = ['present', 'late', 'absent', 'excused'] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];

/** Derived, user-facing states. */
export const ATTENDANCE_STATES = ['pending', 'checked_in', 'checked_out', 'absent', 'excused'] as const;
export type AttendanceState = (typeof ATTENDANCE_STATES)[number];

export const STATE_LABELS: Record<AttendanceState, string> = {
  pending: 'Not checked in',
  checked_in: 'Checked in',
  checked_out: 'Checked out',
  absent: 'Absent',
  excused: 'Excused',
};

/** Roster filters (state plus the two flags that cut across states). */
export const ROSTER_FILTERS = ['pending', 'checked_in', 'checked_out', 'late', 'absent', 'excused', 'manual'] as const;
export type RosterFilter = (typeof ROSTER_FILTERS)[number];

export const REPORT_TYPES = ['event', 'student', 'college', 'department', 'session', 'late', 'absentees', 'records'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

/** Machine-readable reasons a scan or manual action can be refused. */
export const SCAN_REJECTION_CODES = [
  'INVALID_PASS', 'WRONG_EVENT', 'PASS_REVOKED', 'PASS_REPLACED', 'PASS_EXPIRED', 'PASS_NOT_YET_VALID',
  'REGISTRATION_INACTIVE', 'TEAM_NOT_READY', 'EVENT_NOT_ONGOING', 'ATTENDANCE_DISABLED',
  'NO_ACTIVE_SESSION', 'SESSION_REQUIRED', 'SESSION_CLOSED',
  'CHECKIN_NOT_OPEN', 'CHECKIN_CLOSED', 'CHECKOUT_NOT_OPEN', 'CHECKOUT_CLOSED',
  'DUPLICATE_CHECK_IN', 'NOT_CHECKED_IN', 'ALREADY_CHECKED_OUT',
] as const;
export type ScanRejectionCode = (typeof SCAN_REJECTION_CODES)[number];

export interface AttendanceSettings {
  enabled: boolean;
  /** Check-in opens this many minutes before a session starts (when the session has no explicit time). */
  checkInOpensMinutesBefore: number;
  /** A person arriving later than session start + this many minutes is marked late. */
  lateThresholdMinutes: number;
  /** Check-out stays open this many minutes after a session ends (when the session has no explicit time). */
  checkOutGraceMinutes: number;
  /** Eligibility rule for team events: every scan requires the team to have reached its minimum size. */
  requireTeamReady: boolean;
}

export const DEFAULT_ATTENDANCE_SETTINGS: AttendanceSettings = {
  enabled: true,
  checkInOpensMinutesBefore: 30,
  lateThresholdMinutes: 15,
  checkOutGraceMinutes: 30,
  requireTeamReady: false,
};

export interface SessionTimes {
  startAt: Date | string;
  endAt: Date | string;
  checkInOpensAt?: Date | string | null;
  checkInClosesAt?: Date | string | null;
  lateThresholdMinutes?: number | null;
  checkOutOpensAt?: Date | string | null;
  checkOutClosesAt?: Date | string | null;
}

export interface SessionWindows {
  checkInOpensAt: Date;
  checkInClosesAt: Date;
  lateAfter: Date;
  checkOutOpensAt: Date;
  checkOutClosesAt: Date;
}

const MIN = 60_000;
const d = (v: Date | string) => (v instanceof Date ? v : new Date(v));

/** Resolves every window of a session: explicit session values win, otherwise event-level defaults apply. */
export function computeWindows(s: SessionTimes, cfg: AttendanceSettings = DEFAULT_ATTENDANCE_SETTINGS): SessionWindows {
  const start = d(s.startAt);
  const end = d(s.endAt);
  const late = s.lateThresholdMinutes ?? cfg.lateThresholdMinutes;
  return {
    checkInOpensAt: s.checkInOpensAt ? d(s.checkInOpensAt) : new Date(+start - cfg.checkInOpensMinutesBefore * MIN),
    checkInClosesAt: s.checkInClosesAt ? d(s.checkInClosesAt) : end,
    lateAfter: new Date(+start + late * MIN),
    checkOutOpensAt: s.checkOutOpensAt ? d(s.checkOutOpensAt) : start,
    checkOutClosesAt: s.checkOutClosesAt ? d(s.checkOutClosesAt) : new Date(+end + cfg.checkOutGraceMinutes * MIN),
  };
}

export function lateByMinutes(w: SessionWindows, at: Date): number {
  return at > w.lateAfter ? Math.max(1, Math.round((+at - +w.lateAfter) / MIN)) : 0;
}

export interface RecordLike {
  status: RecordStatus;
  checkedInAt?: Date | string | null;
  checkedOutAt?: Date | string | null;
}

/** Derives the display state of ONE attendance record (or its absence). */
export function stateOfRecord(r: RecordLike | null | undefined): AttendanceState {
  if (!r) return 'pending';
  if (r.status === 'absent') return 'absent';
  if (r.status === 'excused') return 'excused';
  return r.checkedOutAt ? 'checked_out' : 'checked_in';
}

/** Has this session finished (so a missing check-in now means "absent")? */
export function sessionEnded(s: { endAt: Date | string; status?: string }, now = new Date(), graceMinutes = 0): boolean {
  return s.status === 'closed' || +d(s.endAt) + graceMinutes * MIN < +now;
}

/** Percentage rounded to one decimal; 0 when there is nothing to divide by. */
export function percent(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;
}

/** Spreadsheet formula-injection guard for any user-controlled text that ends up in CSV/XLSX. */
export function csvSafe(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}
