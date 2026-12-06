import crypto from 'node:crypto';
import type { Request } from 'express';
import mongoose, { type ClientSession } from 'mongoose';
import { DEFAULT_ATTENDANCE_SETTINGS, PERMISSIONS, can, computeWindows, type AttendanceSettings } from '@campusx/shared';
import { Event, EventSession, QrCredential, Registration, User } from '../../models';
import { env } from '../../config/env';
import { withTransaction } from '../../config/db';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { sha256, safeEqual } from '../../utils/crypto';
import { scopeFilter } from '../../utils/tenant';
import { recordAudit } from '../audit/audit.service';
import { loadManaged } from '../events/events.service';

// ---------------------------------------------------------------------------
// Token primitives
// ---------------------------------------------------------------------------
const TOKEN_PREFIX = 'cx1.';
export const TOKEN_RE = /^cx1\.[A-Za-z0-9_-]{43}$/;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no look-alike characters

/**
 * The QR token is HMAC-SHA256(QR_SECRET, credentialId:version): opaque, 256-bit, containing no personal data.
 * Only its SHA-256 hash is stored, yet the owner can re-open the pass at any time because the token is re-derivable.
 * Bumping `version` (regeneration) yields a different token and thereby kills the previous QR.
 */
export function deriveToken(credentialId: unknown, version: number): string {
  const mac = crypto.createHmac('sha256', env.qrSecret).update(`qr1:${String(credentialId)}:${version}`).digest('base64url');
  return TOKEN_PREFIX + mac;
}

export const hashToken = (token: string) => sha256(token);

/** Uniform random pass code (rejection sampling avoids modulo bias). */
export function newPassCode(): string {
  let out = '';
  while (out.length < 8) {
    for (const b of crypto.randomBytes(16)) {
      if (b < 248 && out.length < 8) out += CODE_ALPHABET[b % CODE_ALPHABET.length]; // 248 = 31 * 8
    }
  }
  return out;
}
export const formatPassCode = (c: string) => `${c.slice(0, 4)}-${c.slice(4)}`;
export const normalisePassCode = (s: string) => s.replace(/[\s-]/g, '').toUpperCase();

export const settingsOf = (event: any): AttendanceSettings => ({ ...DEFAULT_ATTENDANCE_SETTINGS, ...(event.attendance?.toObject?.() ?? event.attendance ?? {}) });

/** Validity window of a pass: from the earliest check-in opening to the end of the last session plus a grace period. */
export async function validityWindow(event: any, session?: ClientSession) {
  const cfg = settingsOf(event);
  const sessions = await EventSession.find({ eventId: event._id }).session(session ?? null).select('startAt endAt checkInOpensAt checkInClosesAt checkOutOpensAt checkOutClosesAt lateThresholdMinutes');
  const times = sessions.length ? sessions : [{ startAt: event.startAt, endAt: event.endAt }];
  const windows = times.map((s: any) => computeWindows(s, cfg));
  const opens = Math.min(...windows.map((w) => +w.checkInOpensAt), +event.startAt - cfg.checkInOpensMinutesBefore * 60_000);
  const closes = Math.max(...windows.map((w) => +w.checkOutClosesAt), +event.endAt);
  return { validFrom: new Date(opens), expiresAt: new Date(closes + env.QR_GRACE_MINUTES * 60_000) };
}

/** Called whenever sessions or settings change so every pass keeps matching the event's real schedule. */
export async function syncCredentialWindows(event: any, session?: ClientSession) {
  const w = await validityWindow(event, session);
  await QrCredential.updateMany({ eventId: event._id, status: 'active' }, { $set: w }, { session });
}

// ---------------------------------------------------------------------------
// Issue / regenerate
// ---------------------------------------------------------------------------
const PASSABLE_STATUSES = ['published', 'registration_open', 'ongoing'];

async function createCredential(event: any, reg: any, issuedBy: string, window: { validFrom: Date; expiresAt: Date }, session?: ClientSession) {
  const _id = new mongoose.Types.ObjectId();
  const token = deriveToken(_id, 1);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const [doc] = await QrCredential.create(
        [{
          _id, collegeId: event.collegeId, eventId: event._id, registrationId: reg._id, userId: reg.userId,
          participantCollegeId: reg.participantCollegeId ?? null, passCode: newPassCode(), tokenHash: hashToken(token),
          version: 1, status: 'active', issuedBy, ...window,
        }],
        { session },
      );
      return doc!;
    } catch (err: any) {
      // A pass-code collision is astronomically unlikely, but retry rather than fail.
      if (err?.code === 11000 && err.keyPattern?.passCode) continue;
      throw err;
    }
  }
  throw Errors.conflict('Could not allocate a pass code, please try again', 'PASS_CODE_COLLISION');
}

async function regenerate(cred: any, by: string | null, reason: string | undefined, window: { validFrom: Date; expiresAt: Date }, session?: ClientSession) {
  const old = await QrCredential.findById(cred._id).select('+tokenHash').session(session ?? null);
  const nextVersion = cred.version + 1;
  const token = deriveToken(cred._id, nextVersion);
  const updated = await QrCredential.findOneAndUpdate(
    { _id: cred._id, version: cred.version }, // lost-update guard: two regenerations cannot both win
    {
      $set: { version: nextVersion, tokenHash: hashToken(token), status: 'active', regeneratedAt: new Date(), ...window },
      $unset: { revokedAt: 1, revokedBy: 1, revokeReason: 1 },
      $push: { retiredHashes: { $each: [old!.tokenHash], $slice: -10 } },
    },
    { new: true, session },
  );
  if (!updated) throw Errors.conflict('The pass was changed by someone else; reload and try again', 'PASS_CHANGED');
  return updated;
}

export function passView(cred: any) {
  return {
    id: cred.id, eventId: String(cred.eventId), registrationId: String(cred.registrationId), passCode: cred.passCode,
    passCodeDisplay: formatPassCode(cred.passCode), status: cred.status, version: cred.version,
    validFrom: cred.validFrom, expiresAt: cred.expiresAt, revokeReason: cred.revokeReason ?? null,
    revokedByOrganizer: !!cred.revokedBy, regeneratedAt: cred.regeneratedAt ?? null,
  };
}

/** Student: idempotently obtain the pass for the caller's OWN confirmed registration. */
async function ensureOwnPass(auth: AuthContext, eventId: string, req: Request) {
  if (!mongoose.isValidObjectId(eventId)) throw Errors.notFound('Event not found');
  const event = await Event.findById(eventId);
  if (!event || !PASSABLE_STATUSES.includes(event.status)) throw Errors.notFound('Event not found');
  if (event.attendance && event.attendance.enabled === false) throw Errors.conflict('QR attendance is turned off for this event', 'ATTENDANCE_DISABLED');
  const reg = await Registration.findOne({ eventId: event._id, userId: auth.userId }); // ownership is part of the query
  if (!reg) throw Errors.notFound('You are not registered for this event');
  if (reg.status !== 'confirmed') throw Errors.conflict('Only confirmed registrations receive a QR pass', 'REGISTRATION_INACTIVE');
  const window = await validityWindow(event);

  const cred = await withTransaction(async (session) => {
    let c = await QrCredential.findOne({ eventId: event._id, registrationId: reg._id }).session(session);
    if (!c) {
      c = await createCredential(event, reg, auth.userId, window, session);
      await recordAudit({ req, collegeId: String(event.collegeId), action: 'attendance.qr.issue', entityType: 'QrCredential', entityId: c.id, metadata: { eventId: event.id, registrationId: reg.id }, session });
    } else if (c.status === 'revoked') {
      if (c.revokedBy) throw Errors.conflict('The organizers revoked this pass. Ask them to issue a new one.', 'PASS_REVOKED');
      // Revoked automatically (earlier cancellation) and the student is confirmed again: re-activate with a NEW token.
      c = await regenerate(c, null, 'Re-registered', window, session);
      await recordAudit({ req, collegeId: String(event.collegeId), action: 'attendance.qr.reactivate', entityType: 'QrCredential', entityId: c.id, metadata: { eventId: event.id }, session });
    }
    return c;
  });
  return { event, reg, cred };
}

/** Organizer: regenerate ONE registration's pass, or bulk-issue passes to everyone who has none. */
async function manageEventPasses(auth: AuthContext, eventId: string, body: { registrationId?: string; all?: boolean; reason?: string }, req: Request) {
  const event = await loadManaged(auth, eventId); // tenant + ownership
  if (!PASSABLE_STATUSES.includes(event.status)) throw Errors.conflict('Passes can only be issued while the event is published, open for registration or ongoing', 'INVALID_STATE');
  const window = await validityWindow(event);

  if (body.registrationId) {
    const reg = await Registration.findOne(scopeFilter(auth, { _id: body.registrationId, eventId: event._id }));
    if (!reg) throw Errors.notFound();
    if (reg.status !== 'confirmed') throw Errors.conflict('Only confirmed registrations can hold a pass', 'REGISTRATION_INACTIVE');
    const cred = await withTransaction(async (session) => {
      let c = await QrCredential.findOne({ eventId: event._id, registrationId: reg._id }).session(session);
      let action: string;
      if (!c) { c = await createCredential(event, reg, auth.userId, window, session); action = 'attendance.qr.issue'; }
      else { c = await regenerate(c, auth.userId, body.reason, window, session); action = 'attendance.qr.regenerate'; }
      await recordAudit({ req, collegeId: auth.collegeId, action, entityType: 'QrCredential', entityId: c.id, metadata: { eventId: event.id, registrationId: reg.id, reason: body.reason }, session });
      return c;
    });
    return { issued: 1, pass: passView(cred) };
  }

  // Bulk issue: only registrations without a pass; existing passes are never touched.
  const have = new Set((await QrCredential.find({ eventId: event._id }).select('registrationId')).map((c) => String(c.registrationId)));
  const regs = (await Registration.find({ eventId: event._id, status: 'confirmed' }).select('_id userId participantCollegeId')).filter((r) => !have.has(String(r._id)));
  let issued = 0;
  for (let i = 0; i < regs.length; i += 200) {
    issued += await withTransaction(async (session) => {
      let n = 0;
      for (const r of regs.slice(i, i + 200)) {
        try { await createCredential(event, r, auth.userId, window, session); n++; }
        catch (err: any) { if (err?.code === 11000 && err.keyPattern?.registrationId !== undefined) continue; throw err; }
      }
      return n;
    });
  }
  await recordAudit({ req, collegeId: auth.collegeId, action: 'attendance.qr.bulk_issue', entityType: 'Event', entityId: event.id, metadata: { issued } });
  return { issued };
}

/** POST /attendance/events/:eventId/qr — role-aware: students get their own pass, organizers manage passes. */
export async function issuePass(auth: AuthContext, eventId: string, body: { registrationId?: string; all?: boolean; reason?: string }, req: Request) {
  if (auth.role === 'student') {
    if (body.registrationId || body.all) throw Errors.forbidden('Students can only generate their own pass');
    const { cred } = await ensureOwnPass(auth, eventId, req);
    return { issued: 1, pass: passView(cred) };
  }
  if (!can(auth.role, PERMISSIONS.ATTENDANCE_MANAGE)) throw Errors.forbidden();
  if (!body.registrationId && !body.all) throw Errors.badRequest('Provide registrationId or all=true');
  return manageEventPasses(auth, eventId, body, req);
}

/** GET /attendance/events/:eventId/my-pass — the caller's own pass plus everything the pass page shows. */
export async function getMyPass(auth: AuthContext, eventId: string) {
  if (!mongoose.isValidObjectId(eventId)) throw Errors.notFound('Event not found');
  const event = await Event.findById(eventId).populate('collegeId', 'name code');
  if (!event) throw Errors.notFound('Event not found');
  const reg = await Registration.findOne({ eventId: event._id, userId: auth.userId });
  if (!reg) throw Errors.notFound('You are not registered for this event');
  const cred = await QrCredential.findOne({ eventId: event._id, registrationId: reg._id });
  const me = await User.findById(auth.userId).populate('collegeId', 'name').select('name collegeId rollNumber');
  const eligible = reg.status === 'confirmed' && PASSABLE_STATUSES.includes(event.status);
  return {
    student: { name: me?.name ?? auth.name, college: (me as any)?.collegeId?.name ?? null, rollNumber: me?.rollNumber ?? null },
    event: {
      id: event.id, title: event.title, slug: event.slug, startAt: event.startAt, endAt: event.endAt, status: event.status,
      venueName: event.venue?.name ?? null, mode: event.mode, organizer: (event as any).collegeId?.name ?? null,
    },
    registration: { id: reg.id, status: reg.status, code: cred ? formatPassCode(cred.passCode) : null },
    eligible,
    pass: cred ? { ...passView(cred), token: cred.status === 'active' ? deriveToken(cred._id, cred.version) : null } : null,
  };
}

/** POST /attendance/qr/:id/revoke */
export async function revokePass(auth: AuthContext, id: string, reason: string, req: Request) {
  if (!mongoose.isValidObjectId(id)) throw Errors.notFound();
  const cred = await QrCredential.findOne(scopeFilter(auth, { _id: id }));
  if (!cred) throw Errors.notFound();
  await loadManaged(auth, String(cred.eventId)); // ownership of the event
  const updated = await withTransaction(async (session) => {
    const u = await QrCredential.findOneAndUpdate(
      { _id: cred._id, status: 'active' },
      { $set: { status: 'revoked', revokedAt: new Date(), revokedBy: auth.userId, revokeReason: reason } },
      { new: true, session },
    );
    if (!u) throw Errors.conflict('This pass is already revoked', 'ALREADY_REVOKED');
    await recordAudit({ req, collegeId: auth.collegeId, action: 'attendance.qr.revoke', entityType: 'QrCredential', entityId: u.id, metadata: { eventId: String(u.eventId), registrationId: String(u.registrationId), reason }, session });
    return u;
  });
  return passView(updated);
}

/** System revocation used by registration cancellation/removal and event cancellation (runs inside their transactions). */
export async function revokeForRegistration(registrationId: unknown, reason: string, session: ClientSession) {
  await QrCredential.updateMany({ registrationId, status: 'active' }, { $set: { status: 'revoked', revokedAt: new Date(), revokeReason: reason }, $unset: { revokedBy: 1 } }, { session });
}
export async function revokeForEvent(eventId: unknown, reason: string, session: ClientSession) {
  await QrCredential.updateMany({ eventId, status: 'active' }, { $set: { status: 'revoked', revokedAt: new Date(), revokeReason: reason }, $unset: { revokedBy: 1 } }, { session });
}

// ---------------------------------------------------------------------------
// Verification (used by the scan service)
// ---------------------------------------------------------------------------
export type Verdict =
  | { ok: true; cred: any }
  | { ok: false; code: 'INVALID_PASS' | 'WRONG_EVENT' | 'PASS_REVOKED' | 'PASS_REPLACED' | 'PASS_EXPIRED' | 'PASS_NOT_YET_VALID'; message: string; cred?: any; crossEvent?: boolean };

export async function verifyToken(eventId: string, token: string, now = new Date()): Promise<Verdict> {
  if (!TOKEN_RE.test(token)) return { ok: false, code: 'INVALID_PASS', message: 'This is not a CampusX pass' };
  const hash = hashToken(token);
  const cred = await QrCredential.findOne({ tokenHash: hash }).select('+tokenHash');
  if (!cred) {
    const retired = await QrCredential.exists({ eventId, retiredHashes: hash });
    if (retired) return { ok: false, code: 'PASS_REPLACED', message: 'This pass was replaced by a newer one' };
    return { ok: false, code: 'INVALID_PASS', message: 'This pass is not recognised' };
  }
  if (!safeEqual(cred.tokenHash, hash)) return { ok: false, code: 'INVALID_PASS', message: 'This pass is not recognised' };
  // Cross-event / cross-tenant: the token is genuine but belongs elsewhere. Reveal nothing about the owner.
  if (String(cred.eventId) !== String(eventId)) return { ok: false, code: 'WRONG_EVENT', message: 'This pass belongs to a different event', crossEvent: true };
  if (cred.status === 'revoked') return { ok: false, code: 'PASS_REVOKED', message: 'This pass has been revoked', cred };
  if (cred.expiresAt <= now) return { ok: false, code: 'PASS_EXPIRED', message: 'This pass has expired', cred };
  if (cred.validFrom > now) return { ok: false, code: 'PASS_NOT_YET_VALID', message: 'This pass is not valid yet', cred };
  return { ok: true, cred };
}
