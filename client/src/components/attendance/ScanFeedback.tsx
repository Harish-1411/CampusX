import { AlertTriangle, CheckCircle2, Clock, LogOut, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AttendeeCard } from '@/lib/attendance';

export type Feedback =
  | { kind: 'success'; mode: 'check_in' | 'check_out'; attendee: AttendeeCard; session: string; late: boolean; replayed: boolean; at: number }
  | { kind: 'warning' | 'error'; code: string; title: string; message: string; attendee?: AttendeeCard; at: number };

export const REJECTION_COPY: Record<string, string> = {
  INVALID_PASS: 'Not a valid CampusX pass', WRONG_EVENT: 'This pass is for a different event', PASS_REVOKED: 'Pass revoked', PASS_REPLACED: 'Old pass: the student has a newer one',
  PASS_EXPIRED: 'Pass expired', PASS_NOT_YET_VALID: 'Pass not valid yet', REGISTRATION_INACTIVE: 'Registration is not active', TEAM_NOT_READY: 'Team is not ready',
  EVENT_NOT_ONGOING: 'Event has not started', ATTENDANCE_DISABLED: 'Attendance is turned off', NO_ACTIVE_SESSION: 'No session is open right now', SESSION_REQUIRED: 'Choose a session',
  SESSION_CLOSED: 'Session is closed', CHECKIN_NOT_OPEN: 'Check-in has not opened', CHECKIN_CLOSED: 'Check-in has closed', CHECKOUT_NOT_OPEN: 'Check-out has not opened', CHECKOUT_CLOSED: 'Check-out has closed',
  DUPLICATE_CHECK_IN: 'Already checked in', NOT_CHECKED_IN: 'Not checked in yet', ALREADY_CHECKED_OUT: 'Already checked out', RATE_LIMITED: 'Too many scans. Slow down a moment.',
};

/** Large, unmistakable result of the last scan. Colour is never the only signal: icon and text always change too. */
export function ScanFeedback({ feedback }: { feedback: Feedback | null }) {
  if (!feedback) {
    return (
      <div className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-6 text-center text-muted-foreground" aria-live="polite">
        <Clock className="h-7 w-7" aria-hidden />
        <p className="text-sm">Waiting for the first scan.</p>
      </div>
    );
  }
  const ok = feedback.kind === 'success';
  const warn = feedback.kind === 'warning';
  const Icon = ok ? (feedback.mode === 'check_out' ? LogOut : CheckCircle2) : warn ? AlertTriangle : XCircle;
  const attendee = feedback.attendee;
  return (
    <div role="status" aria-live="assertive" data-testid="scan-feedback" data-kind={feedback.kind}
      className={cn('rounded-xl border-2 p-5', ok ? 'border-green-500 bg-green-50 text-green-950' : warn ? 'border-amber-400 bg-amber-50 text-amber-950' : 'border-red-500 bg-red-50 text-red-950')}>
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 h-8 w-8 shrink-0" aria-hidden />
        <div className="min-w-0">
          <p className="font-display text-xl font-semibold leading-tight">
            {ok ? (feedback.mode === 'check_in' ? (feedback.late ? 'Checked in (late)' : 'Checked in') : 'Checked out') : feedback.title}
          </p>
          {ok && feedback.replayed && <p className="text-sm">This scan was already recorded a moment ago.</p>}
          {!ok && <p className="mt-0.5 text-sm">{feedback.message}</p>}
          {attendee && (
            <div className="mt-3 text-sm">
              <p className="text-lg font-semibold">{attendee.name}</p>
              <p>{[attendee.rollNumber, attendee.department].filter(Boolean).join(' · ') || '—'}</p>
              <p className="text-muted-foreground">{attendee.college ?? ''}{ok ? ` · ${feedback.session}` : ''}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
