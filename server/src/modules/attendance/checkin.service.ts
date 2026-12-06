import type { Request } from 'express';
import mongoose, { type ClientSession } from 'mongoose';
import { computeWindows, lateByMinutes, stateOfRecord, type ScanMode, type ScanRejectionCode } from '@campusx/shared';
import { AttendanceRecord, EventSession, QrCredential, Registration, Team, User } from '../../models';
import { withTransaction } from '../../config/db';
import type { AuthContext } from '../../types/auth';
import { AppError, Errors } from '../../utils/errors';
import { scopeFilter } from '../../utils/tenant';
import { recordAudit } from '../audit/audit.service';
import { loadManaged } from '../events/events.service';
import { notify } from '../notifications/notify';
import { emitToEvent } from '../../realtime/bus';
import { formatPassCode, normalisePassCode, settingsOf, verifyToken } from './qr.service';
import { ensureDefaultSession, sessionsOf } from './sessions.service';
import { onAttendanceRecorded } from '../gamification/hooks';

const HTTP: Partial<Record<ScanRejectionCode, number>> = {
  INVALID_PASS: 422, WRONG_EVENT: 422, PASS_REVOKED: 422, PASS_REPLACED: 422, PASS_EXPIRED: 422, PASS_NOT_YET_VALID: 422,
  REGISTRATION_INACTIVE: 422, TEAM_NOT_READY: 422,
};
const status = (c: ScanRejectionCode) => HTTP[c] ?? 409;

export interface AttendeeCard { registrationId: string; userId: string; name: string; rollNumber: string | null; college: string | null; department: string | null; avatarUrl: string | null; passCode: string | null }

async function attendeeCard(reg: any, user: any, cred?: any): Promise<AttendeeCard> {
  const u = user ?? (await User.findById(reg.userId).populate('collegeId', 'name').populate('departmentId', 'name'));
  const pop = async (field: 'collegeId' | 'departmentId', model: string) =>
    u?.[field]?.name ?? (u?.[field] && !u[field].name ? (await mongoose.model(model).findById(u[field]).select('name'))?.get('name') : null) ?? null;
  return {
    registrationId: String(reg._id), userId: String(reg.userId), name: u?.name ?? 'Unknown', rollNumber: u?.rollNumber ?? null,
    college: await pop('collegeId', 'College'), department: await pop('departmentId', 'Department'), avatarUrl: u?.avatarUrl ?? null,
    passCode: cred ? formatPassCode(cred.passCode) : null,
  };
}

function recordView(r: any) {
  return {
    id: r.id, sessionId: String(r.sessionId), status: r.status, state: stateOfRecord(r), method: r.method, checkOutMethod: r.checkOutMethod ?? null,
    checkedInAt: r.checkedInAt ?? null, checkedOutAt: r.checkedOutAt ?? null, isLate: !!r.isLate, lateByMinutes: r.lateByMinutes ?? 0, manuallyUpdated: !!r.manuallyUpdated,
  };
}

/** Writes a failure audit entry and throws the matching API error. Failed scans are evidence, so they are logged. */
async function reject(req: Request, auth: AuthContext, event: any, code: ScanRejectionCode, message: string, ctx: { mode?: string; sessionId?: string; registrationId?: string; crossEvent?: boolean; details?: Record<string, unknown> } = {}): Promise<never> {
  await recordAudit({
    req, collegeId: auth.collegeId, action: 'attendance.scan.rejected', entityType: 'Event', entityId: event?.id ?? undefined, outcome: 'failure',
    metadata: { code, mode: ctx.mode, sessionId: ctx.sessionId, registrationId: ctx.registrationId, crossEvent: ctx.crossEvent },
  } as any).catch(() => undefined);
  throw new AppError(status(code), code, message, ctx.details);
}

function assertOperable(event: any) {
  if (settingsOf(event).enabled === false) throw new AppError(409, 'ATTENDANCE_DISABLED', 'QR attendance is turned off for this event');
}

async function resolveSession(auth: AuthContext, event: any, sessionId: string | undefined, now: Date, mode: ScanMode | null, req: Request) {
  const cfg = settingsOf(event);
  if (sessionId) {
    if (!mongoose.isValidObjectId(sessionId)) throw Errors.notFound('Session not found');
    const s = await EventSession.findOne({ _id: sessionId, eventId: event._id });
    if (!s) throw Errors.notFound('Session not found');
    return s;
  }
  const all = await sessionsOf(event, auth.userId);
  if (mode === null) { // manual actions: the only session, otherwise the caller must choose
    if (all.length === 1) return all[0]!;
    return reject(req, auth, event, 'SESSION_REQUIRED', 'This event has several sessions. Choose one.', { details: { sessions: all.map((s) => ({ id: s.id, title: s.title })) } });
  }
  const live = all.filter((s) => {
    if (s.status === 'closed') return false;
    const w = computeWindows(s, cfg);
    return mode === 'check_in' ? now >= w.checkInOpensAt && now <= w.checkInClosesAt : now >= w.checkOutOpensAt && now <= w.checkOutClosesAt;
  });
  if (live.length === 1) return live[0]!;
  if (live.length === 0) return reject(req, auth, event, 'NO_ACTIVE_SESSION', `No session is currently open for ${mode === 'check_in' ? 'check-in' : 'check-out'}`, { mode });
  return reject(req, auth, event, 'SESSION_REQUIRED', 'Several sessions are open. Choose which one you are scanning for.', { mode, details: { sessions: live.map((s) => ({ id: s.id, title: s.title })) } });
}

// ---------------------------------------------------------------------------
// Atomic cores
// ---------------------------------------------------------------------------
interface CoreCtx { event: any; session: any; reg: any; user: any; cred: any | null; method: 'qr' | 'manual'; by: string; clientScanId?: string; now: Date; reason?: string }

type CoreResult = { record: any; created: boolean; replayed?: boolean; duplicate?: any };

/**
 * Atomic check-in. A single upsert on the unique (session, user) key means that however many scans race,
 * exactly one inserts; the rest see the existing record. Runs in the caller's transaction with its audit entry.
 */
async function checkInCore(c: CoreCtx, session: ClientSession, req: Request, auth: AuthContext): Promise<CoreResult> {
  const w = computeWindows(c.session, settingsOf(c.event));
  const late = lateByMinutes(w, c.now);
  const fields = {
    collegeId: c.event.collegeId, eventId: c.event._id, registrationId: c.reg._id, credentialId: c.cred?._id ?? null,
    status: late > 0 ? 'late' : 'present', method: c.method, checkedInAt: c.now, checkedOutAt: null, isLate: late > 0, lateByMinutes: late,
    scannedBy: c.by, participantCollegeId: c.reg.participantCollegeId ?? null, departmentId: c.user?.departmentId ?? null,
    ...(c.clientScanId ? { checkInScanId: c.clientScanId } : {}),
    ...(c.method === 'manual' ? { manuallyUpdated: true, markedBy: c.by, correctionNote: c.reason } : {}),
  };
  const manualEntry = c.method === 'manual' ? [{ at: c.now, by: c.by, reason: c.reason, action: 'manual_check_in', changes: { status: { from: null, to: fields.status } } }] : [];
  const existing = await AttendanceRecord.findOneAndUpdate(
    { sessionId: c.session._id, userId: c.reg.userId },
    { $setOnInsert: { ...fields, rev: 0, corrections: manualEntry } },
    { upsert: true, new: false, session },
  );
  if (!existing) {
    const record = await AttendanceRecord.findOne({ sessionId: c.session._id, userId: c.reg.userId }).session(session);
    await recordAudit({ req, collegeId: auth.collegeId, action: c.method === 'qr' ? 'attendance.check_in' : 'attendance.manual_check_in', entityType: 'AttendanceRecord', entityId: record!.id, metadata: { eventId: c.event.id, sessionId: c.session.id, registrationId: c.reg.id, late: late > 0, reason: c.reason }, session });
    return { record, created: true };
  }
  if (c.clientScanId && existing.checkInScanId === c.clientScanId) return { record: existing, created: false, replayed: true };
  if (['absent', 'excused'].includes(existing.status)) {
    // The person was marked absent/excused earlier but really did turn up: the scan wins, and the history records it.
    const converted = await AttendanceRecord.findOneAndUpdate(
      { _id: existing._id, status: { $in: ['absent', 'excused'] }, rev: existing.rev },
      { $set: { ...fields, manuallyUpdated: true }, $inc: { rev: 1 }, $push: { corrections: { at: c.now, by: c.by, reason: c.reason ?? `Checked in after being marked ${existing.status}`, action: 'scan_over_absent', changes: { status: { from: existing.status, to: fields.status } } } } },
      { new: true, session },
    );
    if (converted) {
      await recordAudit({ req, collegeId: auth.collegeId, action: 'attendance.check_in', entityType: 'AttendanceRecord', entityId: converted.id, metadata: { eventId: c.event.id, sessionId: c.session.id, convertedFrom: existing.status }, session });
      return { record: converted, created: true };
    }
  }
  return { record: existing, created: false, duplicate: existing };
}

/** Atomic check-out: the filter itself demands "checked in and not yet checked out", so invalid sequences cannot slip through. */
async function checkOutCore(c: CoreCtx, session: ClientSession, req: Request, auth: AuthContext): Promise<CoreResult & { reason?: 'NOT_CHECKED_IN' | 'ALREADY_CHECKED_OUT' }> {
  const manual = c.method === 'manual';
  const rec = await AttendanceRecord.findOneAndUpdate(
    { sessionId: c.session._id, userId: c.reg.userId, status: { $in: ['present', 'late'] }, checkedOutAt: null },
    {
      $set: { checkedOutAt: c.now, checkOutMethod: c.method, checkedOutBy: c.by, ...(c.clientScanId ? { checkOutScanId: c.clientScanId } : {}), ...(manual ? { manuallyUpdated: true, markedBy: c.by, correctionNote: c.reason } : {}) },
      $inc: { rev: 1 },
      ...(manual ? { $push: { corrections: { at: c.now, by: c.by, reason: c.reason, action: 'manual_check_out', changes: { checkedOutAt: { from: null, to: c.now.toISOString() } } } } } : {}),
    },
    { new: true, session },
  );
  if (rec) {
    await recordAudit({ req, collegeId: auth.collegeId, action: manual ? 'attendance.manual_check_out' : 'attendance.check_out', entityType: 'AttendanceRecord', entityId: rec.id, metadata: { eventId: c.event.id, sessionId: c.session.id, registrationId: c.reg.id, reason: c.reason }, session });
    return { record: rec, created: true };
  }
  const existing = await AttendanceRecord.findOne({ sessionId: c.session._id, userId: c.reg.userId }).session(session);
  if (!existing || !['present', 'late'].includes(existing.status)) return { record: null, created: false, reason: 'NOT_CHECKED_IN' };
  if (c.clientScanId && existing.checkOutScanId === c.clientScanId) return { record: existing, created: false, replayed: true };
  return { record: existing, created: false, duplicate: existing, reason: 'ALREADY_CHECKED_OUT' };
}

async function sideEffects(kind: 'check_in' | 'check_out' | 'correction', event: any, session: any, reg: any, user: any, record: any) {
  const name = user?.name ?? 'Student';
  const state = stateOfRecord(record);
  emitToEvent(event._id, 'attendance:update', {
    type: kind, eventId: String(event._id), sessionId: String(session._id), at: new Date().toISOString(),
    attendee: { registrationId: String(reg._id), name, state, isLate: !!record.isLate, method: kind === 'check_out' ? record.checkOutMethod : record.method },
  });
  const copy = {
    check_in: { type: 'attendance_checkin' as const, title: 'You are checked in', message: `Your attendance for "${event.title}" (${session.title}) was recorded${record.isLate ? ' as late' : ''}.` },
    check_out: { type: 'attendance_checkout' as const, title: 'You are checked out', message: `Your check-out from "${event.title}" (${session.title}) was recorded.` },
    correction: { type: 'attendance_update' as const, title: 'Your attendance was updated', message: `The organizers updated your attendance for "${event.title}" (${session.title}).` },
  }[kind];
  await notify([{ userId: reg.userId, collegeId: event.collegeId, ...copy, link: '/app/attendance' }]);
  // Slice 7: a committed, staff-verified check-in (or correction to present/late) may earn points. Background, idempotent, never throws.
  if (['present', 'late'].includes(record.status)) onAttendanceRecorded(reg.userId, event._id);
}

// ---------------------------------------------------------------------------
// Scan
// ---------------------------------------------------------------------------
export interface ScanInput { token: string; sessionId?: string; mode: ScanMode; clientScanId?: string }

export async function scan(auth: AuthContext, eventId: string, input: ScanInput, req: Request) {
  const event = await loadManaged(auth, eventId); // 404 for other tenants / non-assigned organizers
  const now = new Date();
  assertOperable(event);
  if (event.status !== 'ongoing') return reject(req, auth, event, 'EVENT_NOT_ONGOING', 'This event has not started. Mark it as ongoing to open check-in.', { mode: input.mode });
  const session = await resolveSession(auth, event, input.sessionId, now, input.mode, req);
  const ctxBase = { mode: input.mode, sessionId: session.id };

  const verdict = await verifyToken(eventId, input.token, now);
  if (!verdict.ok) {
    const who = verdict.cred ? await attendeeCard({ _id: verdict.cred.registrationId, userId: verdict.cred.userId }, null, verdict.cred) : null;
    return reject(req, auth, event, verdict.code, verdict.message, { ...ctxBase, crossEvent: verdict.crossEvent, registrationId: verdict.cred ? String(verdict.cred.registrationId) : undefined, details: who ? { attendee: who } : undefined });
  }
  const cred = verdict.cred;
  const reg = await Registration.findOne({ _id: cred.registrationId, eventId: event._id, userId: cred.userId });
  const user = await User.findById(cred.userId).populate('collegeId', 'name').populate('departmentId', 'name');
  const who = await attendeeCard(reg ?? { _id: cred.registrationId, userId: cred.userId }, user, cred);
  if (!reg || reg.status !== 'confirmed' || !user || user.status !== 'active') {
    return reject(req, auth, event, 'REGISTRATION_INACTIVE', 'This registration is not active (cancelled, removed or suspended)', { ...ctxBase, registrationId: String(cred.registrationId), details: { attendee: who } });
  }
  if (settingsOf(event).requireTeamReady && reg.teamId) {
    const team = await Team.findById(reg.teamId).select('status');
    if (!team || team.status !== 'ready') return reject(req, auth, event, 'TEAM_NOT_READY', 'This participant\'s team is not ready', { ...ctxBase, registrationId: reg.id, details: { attendee: who } });
  }

  const w = computeWindows(session, settingsOf(event));
  if (session.status === 'closed') return reject(req, auth, event, 'SESSION_CLOSED', 'This session is closed', { ...ctxBase, registrationId: reg.id });
  if (input.mode === 'check_in') {
    if (now < w.checkInOpensAt) return reject(req, auth, event, 'CHECKIN_NOT_OPEN', 'Check-in has not opened yet', { ...ctxBase, registrationId: reg.id, details: { opensAt: w.checkInOpensAt } });
    if (now > w.checkInClosesAt) return reject(req, auth, event, 'CHECKIN_CLOSED', 'Check-in has closed', { ...ctxBase, registrationId: reg.id, details: { closedAt: w.checkInClosesAt } });
  } else {
    if (now < w.checkOutOpensAt) return reject(req, auth, event, 'CHECKOUT_NOT_OPEN', 'Check-out has not opened yet', { ...ctxBase, registrationId: reg.id, details: { opensAt: w.checkOutOpensAt } });
    if (now > w.checkOutClosesAt) return reject(req, auth, event, 'CHECKOUT_CLOSED', 'Check-out has closed', { ...ctxBase, registrationId: reg.id, details: { closedAt: w.checkOutClosesAt } });
  }

  const ctx: CoreCtx = { event, session, reg, user, cred, method: 'qr', by: auth.userId, clientScanId: input.clientScanId, now };
  let result: CoreResult & { reason?: string };
  try {
    result = await withTransaction((s) => (input.mode === 'check_in' ? checkInCore(ctx, s, req, auth) : checkOutCore(ctx, s, req, auth)));
  } catch (err: any) {
    if (err?.code !== 11000) throw err; // lost an insert race: someone else created the record a millisecond earlier
    const rec = await AttendanceRecord.findOne({ sessionId: session._id, userId: reg.userId });
    result = { record: rec, created: false, duplicate: rec };
  }

  if (!result.created && !result.replayed) {
    const prior = result.duplicate ?? result.record;
    const code: ScanRejectionCode = input.mode === 'check_in' ? 'DUPLICATE_CHECK_IN' : (result.reason as ScanRejectionCode) ?? 'ALREADY_CHECKED_OUT';
    const msg = { DUPLICATE_CHECK_IN: 'Already checked in for this session', NOT_CHECKED_IN: 'Cannot check out: this person has not checked in', ALREADY_CHECKED_OUT: 'Already checked out of this session' }[code as 'DUPLICATE_CHECK_IN'] ?? 'Scan refused';
    return reject(req, auth, event, code, msg, { ...ctxBase, registrationId: reg.id, details: { attendee: who, record: prior ? recordView(prior) : null } });
  }
  if (result.created) {
    await QrCredential.updateOne({ _id: cred._id }, { $set: { lastScannedAt: now } }).catch(() => undefined);
    void sideEffects(input.mode, event, session, reg, user, result.record).catch((e) => console.error('[attendance] side effects failed', e));
  }
  return { result: 'success', mode: input.mode, replayed: !!result.replayed, attendee: who, session: { id: session.id, title: session.title }, record: recordView(result.record) };
}

// ---------------------------------------------------------------------------
// Manual check-in / check-out
// ---------------------------------------------------------------------------
async function manual(auth: AuthContext, eventId: string, body: { registrationId: string; sessionId?: string; reason: string }, mode: ScanMode, req: Request) {
  const event = await loadManaged(auth, eventId);
  assertOperable(event);
  if (!['ongoing', 'completed'].includes(event.status)) throw new AppError(409, 'EVENT_NOT_ONGOING', 'Attendance can only be recorded while the event is ongoing');
  const reg = await Registration.findOne(scopeFilter(auth, { _id: body.registrationId, eventId: event._id }));
  if (!reg) throw Errors.notFound('Registration not found');
  if (reg.status !== 'confirmed') throw new AppError(422, 'REGISTRATION_INACTIVE', 'This registration is not confirmed');
  const session = await resolveSession(auth, event, body.sessionId, new Date(), null, req);
  const user = await User.findById(reg.userId).populate('collegeId', 'name').populate('departmentId', 'name');
  if (!user) throw Errors.notFound();
  const cred = await QrCredential.findOne({ eventId: event._id, registrationId: reg._id });
  const ctx: CoreCtx = { event, session, reg, user, cred, method: 'manual', by: auth.userId, now: new Date(), reason: body.reason };
  let result: CoreResult & { reason?: string };
  try {
    result = await withTransaction((s) => (mode === 'check_in' ? checkInCore(ctx, s, req, auth) : checkOutCore(ctx, s, req, auth)));
  } catch (err: any) {
    if (err?.code !== 11000) throw err;
    result = { record: null, created: false, duplicate: await AttendanceRecord.findOne({ sessionId: session._id, userId: reg.userId }) };
  }
  const who = await attendeeCard(reg, user, cred);
  if (!result.created) {
    const code = mode === 'check_in' ? 'DUPLICATE_CHECK_IN' : ((result.reason as ScanRejectionCode) ?? 'ALREADY_CHECKED_OUT');
    throw new AppError(409, code, code === 'DUPLICATE_CHECK_IN' ? 'Already checked in. Use a correction to change the record.' : code === 'NOT_CHECKED_IN' ? 'Cannot check out: this person has not checked in' : 'Already checked out', { attendee: who, record: result.duplicate ? recordView(result.duplicate) : null });
  }
  void sideEffects(mode, event, session, reg, user, result.record).catch((e) => console.error('[attendance] side effects failed', e));
  return { result: 'success', mode, attendee: who, session: { id: session.id, title: session.title }, record: recordView(result.record) };
}
export const manualCheckIn = (a: AuthContext, e: string, b: any, r: Request) => manual(a, e, b, 'check_in', r);
export const manualCheckOut = (a: AuthContext, e: string, b: any, r: Request) => manual(a, e, b, 'check_out', r);

// ---------------------------------------------------------------------------
// Correction
// ---------------------------------------------------------------------------
export interface CorrectionInput { reason: string; status?: 'present' | 'late' | 'absent' | 'excused'; checkedInAt?: Date; checkedOutAt?: Date | null }

export async function correct(auth: AuthContext, attendanceId: string, input: CorrectionInput, req: Request) {
  if (!mongoose.isValidObjectId(attendanceId)) throw Errors.notFound();
  const rec = await AttendanceRecord.findOne(scopeFilter(auth, { _id: attendanceId }));
  if (!rec) throw Errors.notFound();
  const event = await loadManaged(auth, String(rec.eventId));
  if (!['ongoing', 'completed'].includes(event.status)) throw new AppError(409, 'EVENT_LOCKED', 'Attendance is locked once results are published or the event is cancelled');
  const session = await EventSession.findById(rec.sessionId);
  if (!session) throw Errors.notFound();

  const horizonLo = +event.startAt - 86_400_000, horizonHi = Math.min(+event.endAt + 2 * 86_400_000, Date.now() + 120_000);
  const inRange = (d: Date, label: string) => { if (+d < horizonLo || +d > horizonHi) throw Errors.badRequest(`${label} must be within the event dates and not in the future`); };

  const w = computeWindows(session, settingsOf(event));
  let status = input.status ?? rec.status;
  let inAt: Date | undefined = rec.checkedInAt ?? undefined;
  let outAt: Date | null = rec.checkedOutAt ?? null;
  if (input.checkedInAt) { inRange(input.checkedInAt, 'Check-in time'); inAt = input.checkedInAt; }
  if (input.checkedOutAt !== undefined) { if (input.checkedOutAt) inRange(input.checkedOutAt, 'Check-out time'); outAt = input.checkedOutAt; }

  const attended = status === 'present' || status === 'late';
  if (!attended) { inAt = undefined; outAt = null; }
  else {
    if (!inAt) throw Errors.badRequest('A check-in time is required for a present or late record');
    if (outAt && outAt < inAt) throw Errors.badRequest('Check-out cannot be before check-in');
    // Moving the check-in time re-derives late/present unless the organizer explicitly chose a status.
    if (input.checkedInAt && !input.status) status = inAt > w.lateAfter ? 'late' : 'present';
  }
  const late = attended ? lateByMinutes(w, inAt!) : 0;
  const isLate = attended && status === 'late';
  const lateMin = status === 'late' ? Math.max(1, late) : 0;

  const next = { status, checkedInAt: inAt ?? null, checkedOutAt: outAt, isLate, lateByMinutes: lateMin };
  const prev = { status: rec.status, checkedInAt: rec.checkedInAt ?? null, checkedOutAt: rec.checkedOutAt ?? null, isLate: !!rec.isLate, lateByMinutes: rec.lateByMinutes ?? 0 };
  const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v);
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of Object.keys(next) as (keyof typeof next)[]) if (iso(next[k]) !== iso(prev[k])) changes[k] = { from: iso(prev[k]), to: iso(next[k]) };
  if (!Object.keys(changes).length) throw Errors.badRequest('The correction does not change anything');

  const updated = await withTransaction(async (s) => {
    const u = await AttendanceRecord.findOneAndUpdate(
      { _id: rec._id, rev: rec.rev }, // someone scanned or corrected meanwhile -> refuse rather than overwrite
      {
        $set: { status, isLate, lateByMinutes: lateMin, checkedOutAt: outAt, manuallyUpdated: true, markedBy: auth.userId, correctionNote: input.reason, ...(inAt ? { checkedInAt: inAt } : {}) },
        ...(!inAt ? { $unset: { checkedInAt: 1 } } : {}),
        $inc: { rev: 1 },
        $push: { corrections: { at: new Date(), by: auth.userId, reason: input.reason, action: 'correction', changes } },
      },
      { new: true, session: s },
    );
    if (!u) throw Errors.conflict('This record changed while you were editing it. Reload and try again.', 'RECORD_CHANGED');
    await recordAudit({ req, collegeId: auth.collegeId, action: 'attendance.correction', entityType: 'AttendanceRecord', entityId: u.id, metadata: { eventId: event.id, sessionId: session.id, reason: input.reason, changes }, session: s });
    return u;
  });
  const [reg, user] = await Promise.all([Registration.findById(rec.registrationId), User.findById(rec.userId).select('name')]);
  if (reg) void sideEffects('correction', event, session, reg, user, updated).catch((e) => console.error('[attendance] side effects failed', e));
  return { ...recordView(updated), corrections: undefined };
}

// ---------------------------------------------------------------------------
// Manual lookup (scanner fallback)
// ---------------------------------------------------------------------------
export async function lookup(auth: AuthContext, eventId: string, q: string, sessionId?: string) {
  const event = await loadManaged(auth, eventId);
  const term = q.trim();
  let regIds: unknown[] = [];
  if (/^[a-f0-9]{24}$/i.test(term)) regIds = [term];
  const code = normalisePassCode(term);
  if (/^[A-Z2-9]{8}$/.test(code)) {
    const c = await QrCredential.findOne({ eventId: event._id, passCode: code }).select('registrationId');
    if (c) regIds.push(c.registrationId);
  }
  let regs = regIds.length ? await Registration.find({ _id: { $in: regIds }, eventId: event._id, status: 'confirmed' }).limit(10) : [];
  if (!regs.length) {
    const safe = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const users = await User.find({ collegeId: { $exists: true }, $or: [{ name: new RegExp(safe, 'i') }, { rollNumber: new RegExp(`^${safe}$`, 'i') }, { email: new RegExp(`^${safe}$`, 'i') }] }).select('_id').limit(100);
    regs = await Registration.find({ eventId: event._id, status: 'confirmed', userId: { $in: users.map((u) => u._id) } }).limit(10);
  }
  const creds = await QrCredential.find({ eventId: event._id, registrationId: { $in: regs.map((r) => r._id) } });
  const credBy = new Map(creds.map((c) => [String(c.registrationId), c]));
  const sid = sessionId && mongoose.isValidObjectId(sessionId) ? sessionId : null;
  const recs = sid ? await AttendanceRecord.find({ sessionId: sid, userId: { $in: regs.map((r) => r.userId) } }) : [];
  const recBy = new Map(recs.map((r) => [String(r.userId), r]));
  return Promise.all(regs.map(async (r) => ({
    ...(await attendeeCard(r, null, credBy.get(String(r._id)))),
    passStatus: credBy.get(String(r._id))?.status ?? 'none',
    state: sid ? stateOfRecord(recBy.get(String(r.userId))) : null,
  })));
}
