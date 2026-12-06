import type { AttendanceSettings, AttendanceState, ScanRejectionCode } from '@campusx/shared';
export type { AttendanceSettings, AttendanceState, ScanRejectionCode };

export interface PassView {
  id: string; eventId: string; registrationId: string; passCode: string; passCodeDisplay: string; status: 'active' | 'revoked';
  version: number; validFrom: string; expiresAt: string; revokeReason: string | null; revokedByOrganizer: boolean; regeneratedAt: string | null;
}
export interface MyPass {
  student: { name: string; college: string | null; rollNumber: string | null };
  event: { id: string; title: string; slug: string; startAt: string; endAt: string; status: string; venueName: string | null; mode: string; organizer: string | null };
  registration: { id: string; status: string; code: string | null };
  eligible: boolean;
  pass: (PassView & { token: string | null }) | null;
}
export interface AttendeeCard { registrationId: string; userId: string; name: string; rollNumber: string | null; college: string | null; department: string | null; avatarUrl: string | null; passCode: string | null }
export interface RecordView { id: string; sessionId: string; status: string; state: AttendanceState; method: string; checkOutMethod: string | null; checkedInAt: string | null; checkedOutAt: string | null; isLate: boolean; lateByMinutes: number; manuallyUpdated: boolean }
export interface ScanResult { result: 'success'; mode: 'check_in' | 'check_out'; replayed?: boolean; attendee: AttendeeCard; session: { id: string; title: string }; record: RecordView }

export interface RosterRow {
  registrationId: string; userId: string; name: string; email: string; rollNumber: string | null; avatarUrl: string | null;
  college: string | null; collegeId: string | null; department: string | null; departmentId: string | null; team: string | null;
  state: AttendanceState; isLate: boolean; manuallyUpdated: boolean; sessionsAttended: number; firstCheckInAt: string | null; lastCheckOutAt: string | null;
  pass: { id: string; status: 'active' | 'revoked'; passCode: string } | null;
}
export interface BreakdownRow { id: string | null; name: string; registered: number; attended: number; late: number; percentage: number }
export interface AttendanceSummary {
  eventId: string; status: string; finalized: boolean; sessionId: string | null; generatedAt: string;
  totals: { registered: number; checkedIn: number; checkedOut: number; currentlyInside: number; pending: number; late: number; absent: number; excused: number; manuallyUpdated: number; percentage: number; sessionParticipationPercentage: number };
  sessions: { id: string; title: string; dayNumber: number; startAt: string; endAt: string; phase: string; registered: number; checkedIn: number; checkedOut: number; late: number; absent: number; pending: number; percentage: number }[];
  byCollege: BreakdownRow[]; byDepartment: BreakdownRow[];
  timeline: { t: string; checkIns: number; checkOuts: number }[]; binMinutes: number;
  recentActivity: { id: string; name: string; rollNumber: string | null; session: string; state: AttendanceState; at: string; isLate: boolean; method: string | null; manuallyUpdated: boolean }[];
}
export interface SessionRow {
  id: string; eventId: string; title: string; description: string | null; startAt: string; endAt: string; location: string | null; status: 'scheduled' | 'open' | 'closed';
  isDefault: boolean; dayNumber: number; phase: 'upcoming' | 'open' | 'ended' | 'closed'; recordCount: number;
  overrides: { checkInOpensAt: string | null; checkInClosesAt: string | null; lateThresholdMinutes: number | null; checkOutOpensAt: string | null; checkOutClosesAt: string | null };
  windows: { checkInOpensAt: string; checkInClosesAt: string; lateAfter: string; checkOutOpensAt: string; checkOutClosesAt: string };
}
export interface HistoryDay { date: string; checkIns: number; checkOuts: number; late: number; sessions: number }
export interface HistoryItem { id: string; name: string; rollNumber: string | null; session: string; state: AttendanceState; checkedInAt: string; checkedOutAt: string | null; isLate: boolean; method: string; manuallyUpdated: boolean }
export interface AttendeeDetail {
  registration: { id: string; status: string; registeredAt: string };
  student: { name: string; email: string; rollNumber: string | null; college: string | null; department: string | null; avatarUrl: string | null };
  pass: { id: string; status: 'active' | 'revoked'; passCode: string; version: number; expiresAt: string; revokeReason: string | null; lastScannedAt: string | null } | null;
  sessions: {
    session: { id: string; title: string; startAt: string; endAt: string; phase: string };
    attendanceId: string | null; state: AttendanceState; status: string | null; checkedInAt: string | null; checkedOutAt: string | null; isLate: boolean; lateByMinutes: number; method: string | null; manuallyUpdated: boolean;
    corrections: { at: string; by: string; reason: string; action: string; changes: Record<string, { from: unknown; to: unknown }> }[];
  }[];
  attended: number; held: number; percentage: number;
}
export interface MyAttendance {
  items: {
    registrationId: string;
    event: { id: string; title: string; slug: string; startAt: string; endAt: string; status: string; venueName: string | null };
    pass: { status: 'active' | 'revoked'; passCode: string; expiresAt: string } | null; qrEnabled: boolean;
    sessions: { sessionId: string | null; title: string; dayNumber: number; startAt: string; endAt: string; state: AttendanceState; checkedInAt: string | null; checkedOutAt: string | null; isLate: boolean }[];
    sessionsHeld: number; sessionsAttended: number; percentage: number;
  }[];
  overall: { events: number; sessionsHeld: number; sessionsAttended: number; percentage: number };
}
