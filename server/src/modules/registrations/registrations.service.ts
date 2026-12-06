import type { Request } from 'express';
import mongoose, { type ClientSession, type FilterQuery } from 'mongoose';
import { Event, Registration, Team, User } from '../../models';
import { withTransaction } from '../../config/db';
import type { AuthContext } from '../../types/auth';
import { AppError, Errors } from '../../utils/errors';
import { buildMeta } from '../../utils/response';
import { toSkip } from '../../utils/pagination';
import { escapeRegex } from '../../utils/validation';
import { scopeFilter } from '../../utils/tenant';
import { recordAudit } from '../audit/audit.service';
import { notify } from '../notifications/notify';
import { checkEligibility, type Eligibility } from '../events/eligibility';
import { loadManaged } from '../events/events.service';
import { removeMemberInternal } from '../teams/teams.service';
import { reconcileEventConversation } from '../chat/chat.hooks';
import { revokeForRegistration } from '../attendance/qr.service';

export const ACTIVE = ['confirmed', 'waitlisted'] as const;

/** A seat is free when the event is unlimited or fewer seats than the capacity are confirmed. */
const seatAvailable = { $or: [{ capacity: { $exists: false } }, { capacity: null }, { $expr: { $lt: ['$confirmedCount', '$capacity'] } }] };

export function eligibilityError(e: Extract<Eligibility, { ok: false }>): AppError {
  const status = e.code === 'LOGIN_REQUIRED' ? 401 : e.code === 'NOT_A_STUDENT' || e.code === 'NOT_ELIGIBLE' ? 403 : 409;
  return new AppError(status, e.code, e.message);
}

/** Loads an event for a student, hiding private events of other colleges as 404. */
export async function loadEventForStudent(auth: AuthContext, eventId: string) {
  if (!mongoose.isValidObjectId(eventId)) throw Errors.notFound('Event not found');
  const event = await Event.findById(eventId);
  if (!event || ['draft', 'pending_approval', 'approved', 'rejected', 'cancelled'].includes(event.status)) throw Errors.notFound('Event not found');
  if (event.visibility === 'private' && String(event.collegeId) !== auth.collegeId) throw Errors.notFound('Event not found');
  return event;
}

/**
 * THE concurrency-critical primitive. Must run inside a transaction.
 *
 * A seat is claimed with ONE conditional atomic update on the Event document
 * (`confirmedCount < capacity`, registration open, nobody queued ahead). If it matches nothing the
 * person joins the waitlist with a second atomic update. Because every claim writes the same Event
 * document, MongoDB's snapshot isolation turns concurrent attempts into write conflicts that are
 * retried one after another, so the capacity can never be exceeded.
 * The unique (eventId, userId) index additionally makes duplicate registrations impossible.
 */
export async function reserveSeat(a: {
  eventId: unknown;
  userId: string;
  participantCollegeId: string | null;
  teamId?: unknown;
  session: ClientSession;
}) {
  const now = new Date();
  const { session } = a;
  const existing = await Registration.findOne({ eventId: a.eventId, userId: a.userId }).session(session);
  if (existing && (ACTIVE as readonly string[]).includes(existing.status)) {
    throw Errors.conflict('You are already registered for this event', 'ALREADY_REGISTERED');
  }

  if (existing?.status === 'rejected') {
    throw Errors.conflict('The organizers removed your registration for this event, so you cannot register again', 'REGISTRATION_REJECTED');
  }

  const open = { _id: a.eventId, status: 'registration_open', registrationOpensAt: { $lte: now }, registrationClosesAt: { $gte: now } };
  let event = await Event.findOneAndUpdate({ $and: [open, { waitlistCount: { $lte: 0 } }, seatAvailable] }, { $inc: { confirmedCount: 1 } }, { new: true, session });
  let status: 'confirmed' | 'waitlisted' = 'confirmed';
  if (!event) {
    event = await Event.findOneAndUpdate(open, { $inc: { waitlistCount: 1 } }, { new: true, session });
    status = 'waitlisted';
  }
  if (!event) throw Errors.conflict('Registration is not open for this event', 'REGISTRATION_CLOSED');

  const fields = {
    collegeId: event.collegeId, eventId: event._id, userId: a.userId, participantCollegeId: a.participantCollegeId,
    teamId: a.teamId ?? null, status, registeredAt: now,
  };
  let registration;
  if (existing) {
    // Re-registering after a cancellation re-uses the document and goes to the BACK of the queue.
    existing.set({ ...fields, cancelledAt: undefined, cancellationReason: undefined, waitlistPosition: undefined });
    registration = await existing.save({ session });
  } else {
    registration = (await Registration.create([fields], { session }))[0]!;
  }
  return { registration, event, outcome: status };
}

/** Moves people from the head of the waitlist into free seats, oldest first. Run inside the transaction that freed the seat. */
export async function promoteWaitlist(eventId: unknown, session: ClientSession) {
  const promoted: any[] = [];
  for (let i = 0; i < 5000; i++) {
    const ev = await Event.findOneAndUpdate(
      { $and: [{ _id: eventId, status: { $in: ['registration_open', 'published', 'ongoing'] }, waitlistCount: { $gt: 0 } }, seatAvailable] },
      { $inc: { confirmedCount: 1, waitlistCount: -1 } },
      { new: true, session },
    );
    if (!ev) break;
    const reg = await Registration.findOneAndUpdate(
      { eventId, status: 'waitlisted' },
      { $set: { status: 'confirmed' }, $unset: { waitlistPosition: 1 } },
      { sort: { registeredAt: 1, _id: 1 }, new: true, session },
    );
    if (!reg) {
      // Counter drift safety net: nobody is actually waiting.
      await Event.updateOne({ _id: eventId }, { $inc: { confirmedCount: -1 }, $set: { waitlistCount: 0 } }, { session });
      break;
    }
    promoted.push(reg);
  }
  return promoted;
}

/** Ends an active registration and keeps the counters exact. Optionally promotes the waitlist. */
export async function releaseRegistration(
  regId: unknown,
  newStatus: 'cancelled' | 'rejected',
  reason: string | undefined,
  session: ClientSession,
  opts: { promote?: boolean } = {},
) {
  const reg = await Registration.findOneAndUpdate(
    { _id: regId, status: { $in: ACTIVE as unknown as string[] } },
    { $set: { status: newStatus, cancelledAt: new Date(), cancellationReason: reason }, $unset: { waitlistPosition: 1 } },
    { new: false, session }, // returns the document as it was BEFORE the change
  );
  if (!reg) throw Errors.conflict('This registration is no longer active', 'NOT_ACTIVE');
  await revokeForRegistration(reg._id, `registration_${newStatus}`, session); // a cancelled/removed person's QR pass dies with the registration
  const wasConfirmed = reg.status === 'confirmed';
  await Event.updateOne({ _id: reg.eventId }, { $inc: wasConfirmed ? { confirmedCount: -1 } : { waitlistCount: -1 } }, { session });
  const promoted = wasConfirmed && opts.promote !== false ? await promoteWaitlist(reg.eventId, session) : [];
  return { reg, wasConfirmed, promoted };
}

export async function announcePromotions(event: { title: string; slug: string; _id?: unknown }, promoted: any[]) {
  // Every release path (cancel, removal, team changes) ends here, after its transaction committed: drop anyone who lost access to the event chat.
  if (event._id) await reconcileEventConversation(event._id);
  if (promoted.length === 0) return;
  const users = await User.find({ _id: { $in: promoted.map((r) => r.userId) } }).select('email');
  const email = new Map(users.map((u) => [u.id, u.email]));
  await notify(promoted.map((r) => ({
    userId: r.userId, collegeId: r.participantCollegeId, type: 'registration_confirmed' as const,
    title: `You're in: a seat opened up for ${event.title}`,
    message: `A place became available and your waitlisted registration for "${event.title}" is now confirmed.`,
    link: `/events/${event.slug}`, email: email.get(String(r.userId)),
  })));
}

async function findConflicts(userId: string, event: any) {
  const regs = await Registration.find({ userId, status: { $in: ACTIVE as unknown as string[] }, eventId: { $ne: event._id } }).select('eventId');
  if (regs.length === 0) return [];
  const overlapping = await Event.find({
    _id: { $in: regs.map((r) => r.eventId) }, status: { $nin: ['cancelled', 'rejected'] },
    startAt: { $lt: event.endAt }, endAt: { $gt: event.startAt },
  }).select('title slug startAt endAt');
  return overlapping.map((e) => ({ id: e.id, slug: e.slug, title: e.title, startAt: e.startAt, endAt: e.endAt }));
}

export async function waitlistPosition(reg: any) {
  return (await Registration.countDocuments({
    eventId: reg.eventId, status: 'waitlisted',
    $or: [{ registeredAt: { $lt: reg.registeredAt } }, { registeredAt: reg.registeredAt, _id: { $lt: reg._id } }],
  })) + 1;
}

// ---------------------------------------------------------------------------
// Student actions
// ---------------------------------------------------------------------------
export async function registerForEvent(auth: AuthContext, eventId: string, req: Request) {
  const event = await loadEventForStudent(auth, eventId);
  const eligibility = checkEligibility(event, { role: auth.role, collegeId: auth.collegeId });
  if (!eligibility.ok) throw eligibilityError(eligibility);
  if (event.participationType === 'team') {
    throw Errors.badRequest('This is a team event. Create a team or join one instead.', { code: 'TEAM_EVENT' });
  }

  const { registration, outcome } = await withTransaction(async (session) => {
    const r = await reserveSeat({ eventId: event._id, userId: auth.userId, participantCollegeId: auth.collegeId, session });
    await recordAudit({ req, collegeId: String(event.collegeId), action: 'registration.create', entityType: 'Registration', entityId: r.registration.id, metadata: { eventId: event.id, outcome: r.outcome }, session });
    return r;
  });

  const position = outcome === 'waitlisted' ? await waitlistPosition(registration) : null;
  const me = await User.findById(auth.userId).select('email');
  await notify([{
    userId: auth.userId, collegeId: auth.collegeId, email: me?.email, link: `/events/${event.slug}`,
    type: outcome === 'confirmed' ? 'registration_confirmed' : 'registration_waitlisted',
    title: outcome === 'confirmed' ? `Registration confirmed: ${event.title}` : `You're on the waitlist: ${event.title}`,
    message: outcome === 'confirmed' ? `You are registered for "${event.title}".` : `"${event.title}" is full. You are number ${position} on the waitlist and will be confirmed automatically if a seat opens.`,
  }]);
  return { registration, outcome, waitlistPosition: position, conflicts: await findConflicts(auth.userId, event) };
}

export async function cancelOwnRegistration(auth: AuthContext, regId: string, req: Request) {
  if (!mongoose.isValidObjectId(regId)) throw Errors.notFound();
  const reg = await Registration.findOne({ _id: regId, userId: auth.userId }); // ownership is part of the query
  if (!reg) throw Errors.notFound();
  if (reg.teamId) throw Errors.badRequest('This registration belongs to a team. Leave or disband the team instead.', { code: 'TEAM_REGISTRATION' });
  const event = await Event.findById(reg.eventId).select('title slug status collegeId');
  if (!event || !['approved', 'published', 'registration_open'].includes(event.status)) {
    throw Errors.conflict('This event has already started or finished, so the registration can no longer be cancelled', 'EVENT_STARTED');
  }
  const { promoted } = await withTransaction(async (session) => {
    const out = await releaseRegistration(reg._id, 'cancelled', 'Cancelled by participant', session);
    await recordAudit({ req, collegeId: String(event.collegeId), action: 'registration.cancel', entityType: 'Registration', entityId: reg.id, metadata: { eventId: String(reg.eventId) }, session });
    return out;
  });
  await announcePromotions(event, promoted);
  return { cancelled: true, promoted: promoted.length };
}

export async function listMine(auth: AuthContext) {
  const regs = await Registration.find({ userId: auth.userId })
    .sort({ createdAt: -1 }).limit(200)
    .populate({ path: 'eventId', select: 'title slug category mode startAt endAt status venue collegeId participationType', populate: { path: 'collegeId', select: 'name code' } })
    .populate('teamId', 'name');
  return Promise.all(regs.filter((r) => r.eventId).map(async (r: any) => ({
    id: r.id, status: r.status, registeredAt: r.registeredAt, cancellationReason: r.cancellationReason ?? null,
    waitlistPosition: r.status === 'waitlisted' ? await waitlistPosition(r) : null,
    team: r.teamId ? { id: String(r.teamId._id), name: r.teamId.name } : null,
    event: {
      id: String(r.eventId._id), slug: r.eventId.slug, title: r.eventId.title, category: r.eventId.category, mode: r.eventId.mode,
      startAt: r.eventId.startAt, endAt: r.eventId.endAt, status: r.eventId.status, venueName: r.eventId.venue?.name ?? null,
      participationType: r.eventId.participationType, college: r.eventId.collegeId ? { name: r.eventId.collegeId.name, code: r.eventId.collegeId.code } : null,
    },
  })));
}

// ---------------------------------------------------------------------------
// Organizer actions (tenant-scoped + ownership-checked)
// ---------------------------------------------------------------------------
export async function listForEvent(auth: AuthContext, eventId: string, q: { page: number; limit: number; status?: string; search?: string }) {
  const event = await loadManaged(auth, eventId);
  const filter: FilterQuery<any> = { eventId: event._id };
  if (q.status) filter.status = q.status;
  if (q.search) {
    const rx = new RegExp(escapeRegex(q.search), 'i');
    const users = await User.find({ $or: [{ name: rx }, { email: rx }, { rollNumber: rx }] }).select('_id').limit(500);
    filter.userId = { $in: users.map((u) => u._id) };
  }
  const scoped = scopeFilter(auth, filter);
  const [items, total, counts, waiting] = await Promise.all([
    Registration.find(scoped).sort({ registeredAt: 1, _id: 1 }).skip(toSkip(q)).limit(q.limit)
      .populate({ path: 'userId', select: 'name email rollNumber collegeId', populate: { path: 'collegeId', select: 'name' } }).populate('teamId', 'name'),
    Registration.countDocuments(scoped),
    Registration.aggregate([{ $match: { eventId: event._id } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    Registration.find({ eventId: event._id, status: 'waitlisted' }).sort({ registeredAt: 1, _id: 1 }).select('_id'),
  ]);
  const position = new Map(waiting.map((w, i) => [w.id, i + 1]));
  return {
    items: items.map((r: any) => ({
      id: r.id, status: r.status, registeredAt: r.registeredAt, cancellationReason: r.cancellationReason ?? null,
      waitlistPosition: position.get(r.id) ?? null, team: r.teamId ? { id: String(r.teamId._id), name: r.teamId.name } : null,
      user: r.userId ? { id: String(r.userId._id), name: r.userId.name, email: r.userId.email, rollNumber: r.userId.rollNumber ?? null, college: r.userId.collegeId?.name ?? null } : null,
    })),
    summary: Object.fromEntries(counts.map((c) => [c._id, c.n])) as Record<string, number>,
    meta: buildMeta(q.page, q.limit, total),
  };
}

export async function removeRegistration(auth: AuthContext, eventId: string, regId: string, reason: string | undefined, req: Request) {
  const event = await loadManaged(auth, eventId);
  if (!mongoose.isValidObjectId(regId)) throw Errors.notFound();
  const reg = await Registration.findOne(scopeFilter(auth, { _id: regId, eventId: event._id }));
  if (!reg) throw Errors.notFound();

  const promoted = await withTransaction(async (session) => {
    let promoted: any[];
    if (reg.teamId) {
      // Removing a team member also updates the team (and disbands it if the leader is removed).
      promoted = await removeMemberInternal({ teamId: reg.teamId, userId: String(reg.userId), memberStatus: 'removed', registrationStatus: 'rejected', reason: reason ?? 'Removed by organizer', session });
    } else {
      ({ promoted } = await releaseRegistration(reg._id, 'rejected', reason ?? 'Removed by organizer', session));
    }
    await recordAudit({ req, collegeId: auth.collegeId, action: 'registration.remove', entityType: 'Registration', entityId: reg.id, metadata: { eventId: event.id, userId: String(reg.userId), reason }, session });
    return promoted;
  });
  await announcePromotions(event, promoted);
  await notify([{ userId: reg.userId, collegeId: reg.participantCollegeId, type: 'system', title: `Registration removed: ${event.title}`, message: `The organizers removed your registration for "${event.title}".${reason ? ` Reason: ${reason}` : ''}` }]);
  return { removed: true, promoted: promoted.length };
}
