import { Event } from '../../models';
import { autoIssueForEvent } from '../certificates/issue.service';
import { syncAttendance, syncEvent } from './sync.service';
import { track } from './tracker';

/**
 * Lifecycle hooks called by the attendance and events modules AFTER their own transaction committed.
 * They never throw (gamification must not break check-in or event management) and run in the background;
 * `settleGamification` lets tests and shutdown wait for them. Everything they do is idempotent, so a missed hook is
 * harmless: the student's next "refresh" (or an organiser's event sync) awards whatever is still owed.
 */
export { settleGamification } from './tracker';

/** A verified check-in (QR scan, manual check-in or a correction to present/late) was committed. */
export function onAttendanceRecorded(userId: unknown, eventId: unknown) {
  track('attendance award', () => syncAttendance(String(userId), { eventId: String(eventId) }));
}

/** An event was just marked completed: pay out attendance/completion points and auto-issue configured certificates. */
export function onEventCompleted(eventId: unknown) {
  track('event completion', async () => {
    const event = await Event.findById(eventId);
    if (!event || event.status !== 'completed') return;
    await syncEvent(String(event._id));
    await autoIssueForEvent(event);
  });
}
