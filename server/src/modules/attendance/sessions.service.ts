import type { Request } from 'express';
import mongoose from 'mongoose';
import { computeWindows, sessionEnded, type AttendanceSettings } from '@campusx/shared';
import { AttendanceRecord, Event, EventSession } from '../../models';
import { withTransaction } from '../../config/db';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { recordAudit } from '../audit/audit.service';
import { loadManaged } from '../events/events.service';
import { settingsOf, syncCredentialWindows } from './qr.service';

const DAY = 86_400_000;
/** Event states in which sessions/settings may be edited. */
export const EDITABLE_STATUSES = ['approved', 'published', 'registration_open', 'ongoing', 'completed'];

const dayNumber = (event: any, startAt: Date) => Math.max(1, Math.floor((+startAt - +event.startAt) / DAY) + 1);

export function sessionView(s: any, cfg: AttendanceSettings, now = new Date()) {
  const w = computeWindows(s, cfg);
  const ended = sessionEnded(s, now);
  const phase = s.status === 'closed' ? 'closed' : ended ? 'ended' : now >= w.checkInOpensAt ? 'open' : 'upcoming';
  return {
    id: s.id, eventId: String(s.eventId), title: s.title, description: s.description ?? null, startAt: s.startAt, endAt: s.endAt,
    location: s.location ?? null, status: s.status, isDefault: !!s.isDefault, dayNumber: s.dayNumber ?? 1, phase,
    overrides: {
      checkInOpensAt: s.checkInOpensAt ?? null, checkInClosesAt: s.checkInClosesAt ?? null, lateThresholdMinutes: s.lateThresholdMinutes ?? null,
      checkOutOpensAt: s.checkOutOpensAt ?? null, checkOutClosesAt: s.checkOutClosesAt ?? null,
    },
    windows: w,
  };
}

/** An event that never defined sessions gets exactly one implicit session spanning the event (race-safe via a partial unique index). */
export async function ensureDefaultSession(event: any, actorId: string) {
  if (await EventSession.exists({ eventId: event._id })) return;
  try {
    await EventSession.findOneAndUpdate(
      { eventId: event._id, isDefault: true },
      { $setOnInsert: { collegeId: event.collegeId, eventId: event._id, title: 'Event attendance', startAt: event.startAt, endAt: event.endAt, status: 'scheduled', isDefault: true, dayNumber: 1, createdBy: actorId } },
      { upsert: true },
    );
  } catch (e: any) { if (e?.code !== 11000) throw e; }
}

export async function sessionsOf(event: any, actorId: string) {
  await ensureDefaultSession(event, actorId);
  return EventSession.find({ eventId: event._id }).sort({ startAt: 1, createdAt: 1 });
}

export async function listSessions(auth: AuthContext, eventId: string) {
  const event = await loadManaged(auth, eventId);
  const cfg = settingsOf(event);
  const sessions = await sessionsOf(event, auth.userId);
  const counts = await AttendanceRecord.aggregate([{ $match: { eventId: event._id } }, { $group: { _id: '$sessionId', n: { $sum: 1 } } }]);
  const byId = new Map(counts.map((c) => [String(c._id), c.n]));
  return sessions.map((s) => ({ ...sessionView(s, cfg), recordCount: byId.get(s.id) ?? 0 }));
}

function checkTimes(event: any, v: any) {
  const start = new Date(v.startAt), end = new Date(v.endAt);
  if (!(start < end)) throw Errors.badRequest('Session end must be after its start');
  if (start < event.startAt || end > event.endAt) throw Errors.badRequest('A session must fall within the event dates');
  const o = { co: v.checkInOpensAt, cc: v.checkInClosesAt, oo: v.checkOutOpensAt, oc: v.checkOutClosesAt };
  if (o.co && o.cc && !(new Date(o.co) < new Date(o.cc))) throw Errors.badRequest('Check-in must close after it opens');
  if (o.oo && o.oc && !(new Date(o.oo) < new Date(o.oc))) throw Errors.badRequest('Check-out must close after it opens');
}

export async function createSession(auth: AuthContext, eventId: string, body: any, req: Request) {
  const event = await loadManaged(auth, eventId);
  if (!EDITABLE_STATUSES.includes(event.status)) throw Errors.conflict('Sessions cannot be added in this event state', 'INVALID_STATE');
  checkTimes(event, body);
  const created = await withTransaction(async (session) => {
    const [doc] = await EventSession.create([{ ...body, collegeId: event.collegeId, eventId: event._id, createdBy: auth.userId, dayNumber: dayNumber(event, new Date(body.startAt)) }], { session });
    await recordAudit({ req, collegeId: auth.collegeId, action: 'attendance.session.create', entityType: 'EventSession', entityId: doc!.id, metadata: { eventId: event.id, title: body.title }, session });
    return doc!;
  });
  await syncCredentialWindows(event);
  return sessionView(created, settingsOf(event));
}

export async function updateSession(auth: AuthContext, sessionId: string, body: any, req: Request) {
  if (!mongoose.isValidObjectId(sessionId)) throw Errors.notFound();
  const existing = await EventSession.findOne({ _id: sessionId, collegeId: auth.collegeId });
  if (!existing) throw Errors.notFound();
  const event = await loadManaged(auth, String(existing.eventId));
  if (!EDITABLE_STATUSES.includes(event.status)) throw Errors.conflict('Sessions cannot be edited in this event state', 'INVALID_STATE');
  const merged = { ...existing.toObject(), ...body };
  const $set: Record<string, unknown> = {}; const $unset: Record<string, 1> = {};
  for (const [k, v] of Object.entries(body)) (v === null ? ($unset[k] = 1) : ($set[k] = v));
  for (const k of Object.keys($unset)) delete (merged as any)[k];
  checkTimes(event, merged);
  if (body.startAt) $set.dayNumber = dayNumber(event, new Date(body.startAt));
  const updated = await withTransaction(async (session) => {
    const u = await EventSession.findOneAndUpdate({ _id: existing._id }, { ...(Object.keys($set).length ? { $set } : {}), ...(Object.keys($unset).length ? { $unset } : {}) }, { new: true, session });
    await recordAudit({ req, collegeId: auth.collegeId, action: 'attendance.session.update', entityType: 'EventSession', entityId: existing.id, metadata: { eventId: event.id, fields: Object.keys(body) }, session });
    return u!;
  });
  await syncCredentialWindows(event);
  return sessionView(updated, settingsOf(event));
}

export async function deleteSession(auth: AuthContext, sessionId: string, req: Request) {
  if (!mongoose.isValidObjectId(sessionId)) throw Errors.notFound();
  const existing = await EventSession.findOne({ _id: sessionId, collegeId: auth.collegeId });
  if (!existing) throw Errors.notFound();
  const event = await loadManaged(auth, String(existing.eventId));
  if (await AttendanceRecord.exists({ sessionId: existing._id })) throw Errors.conflict('This session already has attendance records. Close it instead of deleting it.', 'SESSION_HAS_RECORDS');
  await withTransaction(async (session) => {
    await EventSession.deleteOne({ _id: existing._id }, { session });
    await recordAudit({ req, collegeId: auth.collegeId, action: 'attendance.session.delete', entityType: 'EventSession', entityId: existing.id, metadata: { eventId: event.id, title: existing.title }, session });
  });
  await syncCredentialWindows(event);
}

export async function getSettings(auth: AuthContext, eventId: string) {
  const event = await loadManaged(auth, eventId);
  return settingsOf(event);
}

export async function updateSettings(auth: AuthContext, eventId: string, body: Partial<AttendanceSettings>, req: Request) {
  const event = await loadManaged(auth, eventId);
  if (!EDITABLE_STATUSES.includes(event.status)) throw Errors.conflict('Attendance settings cannot be changed in this event state', 'INVALID_STATE');
  const $set = Object.fromEntries(Object.entries(body).map(([k, v]) => [`attendance.${k}`, v]));
  const updated = await withTransaction(async (session) => {
    const u = await Event.findOneAndUpdate({ _id: event._id }, { $set }, { new: true, session });
    await recordAudit({ req, collegeId: auth.collegeId, action: 'attendance.settings.update', entityType: 'Event', entityId: event.id, metadata: { changes: body }, session });
    return u!;
  });
  await syncCredentialWindows(updated);
  return settingsOf(updated);
}
