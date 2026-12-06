import mongoose from 'mongoose';
import { CERTIFICATE_EVENT_STATUSES, evaluateEligibility, type EligibilityRules, type EligibilityVerdict } from '@campusx/shared';
import { AttendanceRecord, EventSession, Registration } from '../../models';

export const isEventFinished = (event: { status: string }) => (CERTIFICATE_EVENT_STATUSES as readonly string[]).includes(event.status);

/** Number of attendance sessions of an event. An event that never defined sessions has one implicit session. */
export async function totalSessionsOf(eventId: unknown): Promise<number> {
  return Math.max(1, await EventSession.countDocuments({ eventId }));
}

export interface AttendanceCounts { onTime: number; late: number }

/**
 * Verified attendance per user: only organiser-recorded present/late rows count (QR scans and staff manual check-ins).
 * `absent` and `excused` rows never do, and nothing here is ever taken from a client request.
 */
export async function attendanceCounts(eventId: unknown, userIds?: unknown[]): Promise<Map<string, AttendanceCounts>> {
  const match: Record<string, unknown> = { eventId: new mongoose.Types.ObjectId(String(eventId)), status: { $in: ['present', 'late'] } };
  if (userIds) match.userId = { $in: userIds.map((u) => new mongoose.Types.ObjectId(String(u))) };
  const rows = await AttendanceRecord.aggregate([{ $match: match }, { $group: { _id: { u: '$userId', s: '$status' }, n: { $sum: 1 } } }]);
  const out = new Map<string, AttendanceCounts>();
  for (const r of rows) {
    const key = String(r._id.u);
    const cur = out.get(key) ?? { onTime: 0, late: 0 };
    if (r._id.s === 'late') cur.late += r.n; else cur.onTime += r.n;
    out.set(key, cur);
  }
  return out;
}

export interface EligibilityRow { userId: string; registrationId: string | null; verdict: EligibilityVerdict; basis: { attendedSessions: number; totalSessions: number; attendancePercent: number } }

/** Eligibility of one or many users for one event under one rule set. Users without a confirmed registration are reported as ineligible. */
export async function eligibilityFor(event: any, rules: EligibilityRules, userIds?: string[]): Promise<EligibilityRow[]> {
  const regFilter: Record<string, unknown> = { eventId: event._id, status: 'confirmed' };
  if (userIds) regFilter.userId = { $in: userIds };
  const regs = await Registration.find(regFilter).select('userId').lean();
  const regBy = new Map(regs.map((r) => [String(r.userId), String(r._id)]));
  const ids = userIds ?? regs.map((r) => String(r.userId));
  const [counts, total] = await Promise.all([attendanceCounts(event._id, ids), totalSessionsOf(event._id)]);
  const finished = isEventFinished(event);
  return ids.map((userId) => {
    const c = counts.get(userId) ?? { onTime: 0, late: 0 };
    const verdict = evaluateEligibility(rules, { registrationConfirmed: regBy.has(userId), eventFinished: finished, totalSessions: total, onTimeSessions: c.onTime, lateSessions: c.late });
    return { userId, registrationId: regBy.get(userId) ?? null, verdict, basis: { attendedSessions: verdict.attendedSessions, totalSessions: verdict.totalSessions, attendancePercent: verdict.attendancePercent } };
  });
}
