import mongoose from 'mongoose';
import { CERTIFICATE_EVENT_STATUSES, COMPLETION_ATTENDANCE_PERCENT } from '@campusx/shared';
import { AttendanceRecord, Certificate, CareerRoadmap, Event, InterviewSession, JobMatch, ResumeAnalysis } from '../../models';
import { totalSessionsOf } from '../certificates/eligibility.service';
import { awardPoints, type AwardResult } from './award.service';
import { effectiveRule } from './rules.service';
import { User } from '../../models';

export interface SyncSummary { checked: number; awarded: number; byRule: Record<string, number>; points: number; newBadges: string[] }
const empty = (): SyncSummary => ({ checked: 0, awarded: 0, byRule: {}, points: 0, newBadges: [] });

function tally(s: SyncSummary, ruleKey: string, r: AwardResult) {
  s.checked++;
  for (const b of r.newBadges) s.newBadges.push(b.title);
  if (r.status === 'awarded') { s.awarded++; s.points += r.points ?? 0; s.byRule[ruleKey] = (s.byRule[ruleKey] ?? 0) + 1; }
}

const oid = (v: unknown) => new mongoose.Types.ObjectId(String(v));
const FINISHED = CERTIFICATE_EVENT_STATUSES as readonly string[];

/** Verified attendance -> `attendance_verified` (once per event) and, for finished events with enough attendance, `event_completion`. */
export async function syncAttendance(userId: string, only?: { eventId: string }, s: SyncSummary = empty()): Promise<SyncSummary> {
  const match: Record<string, unknown> = { userId: oid(userId), status: { $in: ['present', 'late'] } };
  if (only) match.eventId = oid(only.eventId);
  const rows = await AttendanceRecord.aggregate([{ $match: match }, { $group: { _id: '$eventId', first: { $min: '$checkedInAt' }, n: { $sum: 1 } } }, { $sort: { first: 1 } }]);
  if (!rows.length) return s;
  const events = new Map((await Event.find({ _id: { $in: rows.map((r) => r._id) } }).select('status').lean()).map((e) => [String(e._id), e]));
  for (const r of rows) {
    const ev = events.get(String(r._id));
    if (!ev) continue;
    tally(s, 'attendance_verified', await awardPoints({
      userId, ruleKey: 'attendance_verified', activityRef: `event:${r._id}`, eventId: r._id, awardedAt: r.first ?? undefined, reason: 'Verified check-in at the event',
    }));
    if (FINISHED.includes(ev.status)) {
      const total = await totalSessionsOf(r._id);
      const percent = Math.round((r.n / total) * 1000) / 10;
      if (percent >= COMPLETION_ATTENDANCE_PERCENT) {
        tally(s, 'event_completion', await awardPoints({ userId, ruleKey: 'event_completion', activityRef: `event:${r._id}`, eventId: r._id, reason: `Completed the event with ${percent}% verified attendance` }));
      }
    }
  }
  return s;
}

/** Valid certificates -> `certificate_earned`. Reissued certificates share one key, so a reissue never pays twice. */
export async function syncCertificates(userId: string, s: SyncSummary = empty()): Promise<SyncSummary> {
  const certs = await Certificate.find({ userId, status: 'valid' }).sort({ issuedAt: 1 }).select('eventId type issuedAt eventName').lean();
  for (const c of certs) {
    tally(s, 'certificate_earned', await awardPoints({
      userId, ruleKey: 'certificate_earned', activityRef: `${c.eventId}:${c.type}`, eventId: c.eventId, awardedAt: c.issuedAt ?? undefined, reason: `${c.type} certificate for ${c.eventName}`,
    }));
  }
  return s;
}

/** Completed Slice 6 career activities (all verified from their own records). Oldest first, so capped rules reward the earliest ones. */
export async function syncCareer(userId: string, s: SyncSummary = empty()): Promise<SyncSummary> {
  const user = await User.findById(userId).select('collegeId');
  const cap = async (key: any) => (await effectiveRule(user?.collegeId ?? null, key)).maxPerUser ?? 50;

  for (const a of await ResumeAnalysis.find({ userId, status: 'completed' }).sort({ completedAt: 1, _id: 1 }).limit(await cap('career_resume_analysis')).select('completedAt').lean()) {
    tally(s, 'career_resume_analysis', await awardPoints({ userId, ruleKey: 'career_resume_analysis', activityRef: `analysis:${a._id}`, awardedAt: a.completedAt ?? undefined, reason: 'Completed a resume analysis' }));
  }
  const sessions = await InterviewSession.find({ userId, status: 'completed' }).sort({ completedAt: 1, _id: 1 }).select('completedAt questionCount answeredCount').lean();
  let used = 0; const interviewCap = await cap('career_interview_completed');
  for (const i of sessions) {
    if (i.answeredCount < Math.ceil(i.questionCount / 2)) continue; // an abandoned interview does not count
    if (used++ >= interviewCap) break;
    tally(s, 'career_interview_completed', await awardPoints({ userId, ruleKey: 'career_interview_completed', activityRef: `interview:${i._id}`, awardedAt: i.completedAt ?? undefined, reason: `Finished a mock interview (${i.answeredCount}/${i.questionCount} answered)` }));
  }
  const roadmap = await CareerRoadmap.findOne({ userId }).sort({ createdAt: 1 }).select('createdAt').lean();
  if (roadmap) tally(s, 'career_roadmap_created', await awardPoints({ userId, ruleKey: 'career_roadmap_created', activityRef: `roadmap:${roadmap._id}`, awardedAt: (roadmap as any).createdAt, reason: 'Created a personalised career roadmap' }));
  for (const m of await JobMatch.find({ userId, status: 'completed' }).sort({ completedAt: 1, _id: 1 }).limit(await cap('career_job_match')).select('completedAt').lean()) {
    tally(s, 'career_job_match', await awardPoints({ userId, ruleKey: 'career_job_match', activityRef: `jobmatch:${m._id}`, awardedAt: m.completedAt ?? undefined, reason: 'Completed a job match' }));
  }
  return s;
}

/** Everything that can be verified for one student. Idempotent: running it twice (or in parallel) awards nothing the second time. */
export async function syncUser(userId: string): Promise<SyncSummary> {
  const s = empty();
  await syncAttendance(userId, undefined, s);
  await syncCertificates(userId, s);
  await syncCareer(userId, s);
  return s;
}

async function mapLimit<T>(items: T[], limit: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (i < items.length) { const x = items[i++]!; await fn(x); } }));
}

/** Backfills the points of everyone with verified attendance at one event. */
export async function syncEvent(eventId: string): Promise<SyncSummary> {
  const s = empty();
  const users = await AttendanceRecord.distinct('userId', { eventId, status: { $in: ['present', 'late'] } });
  await mapLimit(users, 8, async (u) => { await syncAttendance(String(u), { eventId }, s); });
  return s;
}
