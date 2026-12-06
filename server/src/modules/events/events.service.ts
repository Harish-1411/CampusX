import { withLimit } from '../tenants/tenant.limits';
import crypto from 'node:crypto';
import type { Request } from 'express';
import mongoose, { type FilterQuery } from 'mongoose';
import {
  APPROVER_ACTIONS, EVENT_TRANSITIONS, PUBLIC_EVENT_STATUSES, type EventAction, type EventStatus,
} from '@campusx/shared';
import { College, Department, Event, Registration, Team, User } from '../../models';
import { withTransaction } from '../../config/db';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { idOf } from '../../utils/ids';
import { buildMeta } from '../../utils/response';
import { toSkip } from '../../utils/pagination';
import { findScopedById, requireTenant, scopeFilter } from '../../utils/tenant';
import { escapeRegex } from '../../utils/validation';
import { recordAudit } from '../audit/audit.service';
import { notify } from '../notifications/notify';
import { checkEligibility } from './eligibility';
import { announcePromotions, promoteWaitlist } from '../registrations/registrations.service';
import { canManage } from './manage';
import { onEventTransition } from '../chat/chat.hooks';
import { onEventCompleted } from '../gamification/hooks';
import { revokeForEvent } from '../attendance/qr.service';

const FULL_EDIT: EventStatus[] = ['draft', 'rejected'];
const LIMITED_EDIT: EventStatus[] = ['approved', 'published', 'registration_open'];
/** After approval only fields that do not change what was approved may be edited. */
const LIMITED_FIELDS = ['description', 'tags', 'bannerUrl', 'venue', 'meetingUrl', 'capacity', 'registrationClosesAt'];

const slugify = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_-]+/g, '-').slice(0, 60) || 'event';

// ---------------------------------------------------------------------------
// Access control
// ---------------------------------------------------------------------------
export { canManage };

/** Loads an event the caller may manage. Foreign tenants and unassigned organizers both get a plain 404. */
export async function loadManaged(auth: AuthContext, id: string) {
  const event = await findScopedById(Event, id, auth);
  if (!canManage(auth, event)) throw Errors.notFound();
  return event;
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------
function validateSchedule(v: { startAt: Date; endAt: Date; registrationOpensAt: Date; registrationClosesAt: Date }) {
  const problems: { path: string; message: string }[] = [];
  if (!(v.endAt > v.startAt)) problems.push({ path: 'endAt', message: 'The event must end after it starts' });
  if (!(v.registrationClosesAt > v.registrationOpensAt)) problems.push({ path: 'registrationClosesAt', message: 'Registration must close after it opens' });
  if (v.registrationClosesAt > v.endAt) problems.push({ path: 'registrationClosesAt', message: 'Registration must close before the event ends' });
  if (problems.length) throw Errors.validation(problems);
}

async function validateRelations(auth: AuthContext, input: Record<string, any>) {
  const collegeId = requireTenant(auth);
  if (input.departmentId) {
    const d = await Department.exists({ _id: input.departmentId, collegeId, isActive: true });
    if (!d) throw Errors.badRequest('The selected department does not belong to your college');
  }
  if (input.eligibleCollegeIds?.length) {
    if (new Set(input.eligibleCollegeIds).size !== input.eligibleCollegeIds.length) throw Errors.badRequest('Duplicate colleges in the eligibility list');
    const n = await College.countDocuments({ _id: { $in: input.eligibleCollegeIds }, status: 'active' });
    if (n !== input.eligibleCollegeIds.length) throw Errors.badRequest('Every eligible college must be an active college on CampusX');
  }
  if (input.organizerIds) {
    if (auth.role !== 'college_admin') throw Errors.forbidden('Only a college admin can assign organizers');
    const n = await User.countDocuments({ _id: { $in: input.organizerIds }, collegeId, role: { $in: ['organizer', 'college_admin'] }, status: 'active' });
    if (n !== new Set(input.organizerIds).size) throw Errors.badRequest('Organizers must be active organizers or admins of your college');
  }
}

function normaliseTeamSettings(input: { participationType?: string; teamSize?: { min: number; max: number } }) {
  if (input.participationType === 'team') {
    if (!input.teamSize) throw Errors.validation([{ path: 'teamSize', message: 'Team events need a team size' }]);
    if (input.teamSize.max < input.teamSize.min) throw Errors.validation([{ path: 'teamSize.max', message: 'Maximum team size must be at least the minimum' }]);
    return input.teamSize;
  }
  return { min: 1, max: 1 };
}

// ---------------------------------------------------------------------------
// Create / read / update / delete (management)
// ---------------------------------------------------------------------------
export async function createEvent(auth: AuthContext, input: Record<string, any>, req: Request) {
  const collegeId = requireTenant(auth);
  validateSchedule(input as any);
  await validateRelations(auth, input);
  const teamSize = normaliseTeamSettings(input);

  const base = {
    ...input,
    teamSize,
    collegeId,
    createdBy: auth.userId,
    organizerIds: input.organizerIds ?? [auth.userId],
    status: 'draft',
    statusHistory: [{ from: null, to: 'draft', by: auth.userId, at: new Date() }],
  };
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      // Slice 8: the college's event limit (if one is set) is checked atomically with the insert.
      const event = await withLimit(collegeId, 'maxEvents', async (session) => (await Event.create([{ ...base, slug: `${slugify(input.title)}-${crypto.randomBytes(3).toString('hex')}` }], { session }))[0]!);
      await recordAudit({ req, collegeId, action: 'event.create', entityType: 'Event', entityId: event.id, metadata: { title: event.title, category: event.category } });
      return event;
    } catch (err: any) {
      if (err?.code === 11000 && err.keyPattern?.slug) continue; // astronomically unlikely slug collision
      throw err;
    }
  }
  throw new Error('Could not allocate a unique event slug');
}

export async function listManaged(auth: AuthContext, q: { page: number; limit: number; status?: string; category?: string; search?: string }) {
  const filter: FilterQuery<any> = {};
  if (q.status) filter.status = q.status;
  if (q.category) filter.category = q.category;
  if (q.search) filter.title = new RegExp(escapeRegex(q.search), 'i');
  // Organizers only see the events they created or are assigned to; college admins see the whole college.
  if (auth.role === 'organizer') filter.$or = [{ createdBy: auth.userId }, { organizerIds: auth.userId }];
  const scoped = scopeFilter(auth, filter);
  const [items, total] = await Promise.all([
    Event.find(scoped).sort({ createdAt: -1 }).skip(toSkip(q)).limit(q.limit).populate('organizerIds', 'name email'),
    Event.countDocuments(scoped),
  ]);
  return { items, meta: buildMeta(q.page, q.limit, total) };
}

export async function getManaged(auth: AuthContext, id: string) {
  const event = await loadManaged(auth, id);
  return event.populate([{ path: 'organizerIds', select: 'name email' }, { path: 'eligibleCollegeIds', select: 'name code' }, { path: 'departmentId', select: 'name code' }]);
}

export async function updateEvent(auth: AuthContext, id: string, patch: Record<string, any>, req: Request) {
  const event = await loadManaged(auth, id);
  const status = event.status as EventStatus;
  const full = FULL_EDIT.includes(status);
  if (!full && !LIMITED_EDIT.includes(status)) {
    throw Errors.conflict(`An event that is ${status.replace(/_/g, ' ')} can no longer be edited`, 'EVENT_LOCKED');
  }
  if (!full) {
    const locked = Object.keys(patch).filter((k) => !LIMITED_FIELDS.includes(k));
    if (locked.length) throw Errors.conflict(`These fields cannot be changed after approval: ${locked.join(', ')}`, 'FIELD_LOCKED');
  }
  if (patch.capacity != null && patch.capacity < event.confirmedCount) {
    throw Errors.conflict(`Capacity cannot be lower than the ${event.confirmedCount} confirmed registrations`, 'CAPACITY_BELOW_CONFIRMED');
  }

  const merged = {
    startAt: patch.startAt ?? event.startAt,
    endAt: patch.endAt ?? event.endAt,
    registrationOpensAt: patch.registrationOpensAt ?? event.registrationOpensAt,
    registrationClosesAt: patch.registrationClosesAt ?? event.registrationClosesAt,
  };
  validateSchedule(merged);
  await validateRelations(auth, patch);

  const $set: Record<string, unknown> = {};
  const $unset: Record<string, 1> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) $unset[key] = 1;
    else if (key === 'venue') $set.venue = { ...((event.venue as any)?.toObject?.() ?? {}), ...(value as object) };
    else $set[key] = value;
  }
  const nextType = (patch.participationType as string | undefined) ?? event.participationType;
  if (patch.participationType !== undefined || patch.teamSize !== undefined) {
    $set.teamSize = normaliseTeamSettings({ participationType: nextType, teamSize: (patch.teamSize as any) ?? (event.teamSize as any)?.toObject?.() });
  }

  const capacityChanged = 'capacity' in patch;
  const { updated, promoted } = await withTransaction(async (session) => {
    const updated = await Event.findOneAndUpdate(
      { _id: event._id, status: event.status },
      { ...(Object.keys($set).length ? { $set } : {}), ...(Object.keys($unset).length ? { $unset } : {}) },
      { new: true, session, runValidators: true },
    );
    if (!updated) throw Errors.conflict('The event changed while you were editing it. Reload and try again.', 'EVENT_CHANGED');
    // Raising (or removing) the capacity may free seats for people on the waitlist.
    const promoted = capacityChanged ? await promoteWaitlist(updated.id, session) : [];
    return { updated, promoted };
  });
  await recordAudit({ req, collegeId: auth.collegeId, action: 'event.update', entityType: 'Event', entityId: updated.id, metadata: { fields: Object.keys(patch) } });
  await announcePromotions(updated, promoted);
  return updated;
}

export async function deleteEvent(auth: AuthContext, id: string, req: Request) {
  const event = await loadManaged(auth, id);
  if (!['draft', 'rejected'].includes(event.status)) {
    throw Errors.conflict('Only draft or rejected events can be deleted. Cancel the event instead.', 'INVALID_STATE');
  }
  const deleted = await Event.findOneAndDelete({ _id: event._id, status: { $in: ['draft', 'rejected'] } });
  if (!deleted) throw Errors.conflict('The event changed state; reload and try again.', 'EVENT_CHANGED');
  await recordAudit({ req, collegeId: auth.collegeId, action: 'event.delete', entityType: 'Event', entityId: id, metadata: { title: event.title } });
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------
function assertReadyForApproval(event: any) {
  const problems: { path: string; message: string }[] = [];
  if (event.endAt <= new Date()) problems.push({ path: 'endAt', message: 'The event has already ended' });
  if (event.registrationClosesAt <= new Date()) problems.push({ path: 'registrationClosesAt', message: 'The registration deadline has already passed' });
  if (['offline', 'hybrid'].includes(event.mode) && !event.venue?.name) problems.push({ path: 'venue.name', message: 'A venue is required for offline and hybrid events' });
  if (['online', 'hybrid'].includes(event.mode) && !event.meetingUrl) problems.push({ path: 'meetingUrl', message: 'A meeting link is required for online and hybrid events' });
  if (!event.description || event.description.length < 20) problems.push({ path: 'description', message: 'Add a description of at least 20 characters' });
  if (problems.length) throw Errors.validation(problems, 'The event is not ready to be submitted');
}

export async function transitionEvent(auth: AuthContext, id: string, action: EventAction, note: string | undefined, req: Request) {
  const rule = EVENT_TRANSITIONS[action];
  if (APPROVER_ACTIONS.includes(action) && auth.role !== 'college_admin') {
    await recordAudit({ req, action: `event.${action}`, outcome: 'denied', entityType: 'Event', entityId: id });
    throw Errors.forbidden('Only a college admin can approve or reject events');
  }
  const event = await loadManaged(auth, id);
  if (!rule.from.includes(event.status as EventStatus)) {
    throw Errors.conflict(`Cannot ${action.replace(/_/g, ' ')} an event that is ${event.status.replace(/_/g, ' ')}`, 'INVALID_TRANSITION');
  }
  if (action === 'reject' && !note) throw Errors.badRequest('Please give the organizer a reason for rejecting the event');
  if (action === 'submit') assertReadyForApproval(event);
  if (action === 'publish' && event.registrationClosesAt <= new Date()) throw Errors.badRequest('The registration deadline has already passed');

  const history = { from: event.status, to: rule.to, by: auth.userId, at: new Date(), note };
  const $set: Record<string, unknown> = { status: rule.to };
  const $unset: Record<string, 1> = {};
  if (action === 'approve') Object.assign($set, { approvedBy: auth.userId, approvedAt: new Date() }), ($unset.rejectionReason = 1);
  if (action === 'reject') $set.rejectionReason = note;
  if (action === 'publish') $set.publishedAt = new Date();

  let updated: any;
  let affectedUsers: unknown[] = [];
  if (action === 'cancel') {
    ({ updated, affectedUsers } = await cancelEvent(event, history, req));
  } else {
    updated = await Event.findOneAndUpdate(
      { _id: event._id, status: { $in: rule.from } }, // atomic: a concurrent transition makes this miss
      { $set, ...(Object.keys($unset).length ? { $unset } : {}), $push: { statusHistory: history } },
      { new: true },
    );
    if (!updated) throw Errors.conflict('The event changed state while you were acting. Reload and try again.', 'INVALID_TRANSITION');
    await recordAudit({ req, collegeId: auth.collegeId, action: `event.${action}`, entityType: 'Event', entityId: updated.id, metadata: { from: history.from, to: rule.to, note } });
  }

  if (action === 'approve' || action === 'reject') {
    const creator = await User.findById(updated.createdBy).select('email');
    await notify([{
      userId: updated.createdBy, collegeId: updated.collegeId, type: 'event_approval', email: creator?.email,
      title: action === 'approve' ? `"${updated.title}" was approved` : `"${updated.title}" needs changes`,
      message: action === 'approve' ? 'Your event is approved and can now be published.' : `Your event was not approved. Reason: ${note}`,
      link: `/app/events/${updated.id}`,
    }]);
  }
  await onEventTransition(updated, action); // Slice 5: create / lock the event's chat
  if (action === 'complete') onEventCompleted(updated._id); // Slice 7: attendance/completion points and auto-issued certificates (background)
  if (action === 'cancel' && affectedUsers.length) {
    await notify(affectedUsers.map((userId) => ({
      userId, collegeId: updated.collegeId, type: 'system' as const,
      title: `${updated.title} was cancelled`,
      message: `The organizers cancelled "${updated.title}".${note ? ` Reason: ${note}` : ''}`,
      link: `/events/${updated.slug}`,
    })));
  }
  return updated;
}

async function cancelEvent(event: any, history: Record<string, unknown>, req: Request) {
  return withTransaction(async (session) => {
    const updated = await Event.findOneAndUpdate(
      { _id: event._id, status: { $in: EVENT_TRANSITIONS.cancel.from } },
      { $set: { status: 'cancelled', confirmedCount: 0, waitlistCount: 0 }, $push: { statusHistory: history } },
      { new: true, session },
    );
    if (!updated) throw Errors.conflict('The event changed state while you were acting. Reload and try again.', 'INVALID_TRANSITION');
    const active = { eventId: event._id, status: { $in: ['confirmed', 'waitlisted'] } };
    const affectedUsers = (await Registration.find(active).select('userId').session(session)).map((r) => r.userId);
    await Registration.updateMany(active, { $set: { status: 'cancelled', cancelledAt: new Date(), cancellationReason: 'Event cancelled' }, $unset: { waitlistPosition: 1 } }, { session });
    await Team.updateMany({ eventId: event._id, status: { $ne: 'disbanded' } }, { $set: { status: 'disbanded' } }, { session });
    await revokeForEvent(event._id, 'event_cancelled', session);
    await recordAudit({ req, collegeId: String(event.collegeId), action: 'event.cancel', entityType: 'Event', entityId: updated.id, metadata: { from: history.from, note: history.note, registrationsCancelled: affectedUsers.length }, session });
    return { updated, affectedUsers };
  });
}

// ---------------------------------------------------------------------------
// Public catalogue (optional authentication)
// ---------------------------------------------------------------------------
type Viewer = AuthContext | undefined;

export function catalogAccess(viewer: Viewer): FilterQuery<any> {
  const base: FilterQuery<any> = { status: { $in: PUBLIC_EVENT_STATUSES as unknown as string[] } };
  // Private events are only visible to members of the organising college.
  base.$or = viewer?.collegeId ? [{ visibility: 'public' }, { collegeId: new mongoose.Types.ObjectId(viewer.collegeId) }] : [{ visibility: 'public' }];
  return base;
}

export function toCatalogEvent(ev: any) {
  const c = ev.collegeId && typeof ev.collegeId === 'object' && ev.collegeId.name ? ev.collegeId : null;
  const cap = ev.capacity ?? null;
  return {
    id: String(ev._id),
    slug: ev.slug,
    title: ev.title,
    category: ev.category,
    mode: ev.mode,
    visibility: ev.visibility,
    status: ev.status,
    startAt: ev.startAt,
    endAt: ev.endAt,
    registrationOpensAt: ev.registrationOpensAt,
    registrationClosesAt: ev.registrationClosesAt,
    venueName: ev.venue?.name ?? null,
    capacity: cap,
    confirmedCount: ev.confirmedCount,
    waitlistCount: ev.waitlistCount,
    spotsLeft: cap == null ? null : Math.max(0, cap - ev.confirmedCount),
    isFull: cap != null && ev.confirmedCount >= cap,
    participationType: ev.participationType,
    teamSize: ev.teamSize ? { min: ev.teamSize.min, max: ev.teamSize.max } : null,
    bannerUrl: ev.bannerUrl ?? null,
    tags: ev.tags ?? [],
    allowExternalColleges: ev.allowExternalColleges,
    college: c ? { id: String(c._id), name: c.name, code: c.code, logoUrl: c.logoUrl ?? null } : null,
  };
}

export async function listCatalog(viewer: Viewer, q: Record<string, any>) {
  const and: FilterQuery<any>[] = [catalogAccess(viewer)];
  const now = new Date();
  if (q.category?.length) and.push({ category: { $in: q.category } });
  if (q.mode) and.push({ mode: q.mode });
  if (q.participation) and.push({ participationType: q.participation });
  if (q.collegeId) and.push({ collegeId: new mongoose.Types.ObjectId(q.collegeId) });
  if (q.registrationOpen) and.push({ status: 'registration_open', registrationOpensAt: { $lte: now }, registrationClosesAt: { $gte: now } });
  if (q.q) {
    const rx = new RegExp(escapeRegex(q.q), 'i');
    and.push({ $or: [{ title: rx }, { tags: rx }, { description: rx }] });
  }
  if (q.from || q.to) and.push({ startAt: { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) } });
  switch (q.when) {
    case 'current': and.push({ endAt: { $gte: now } }); break;
    case 'upcoming': and.push({ startAt: { $gt: now } }); break;
    case 'ongoing': and.push({ startAt: { $lte: now }, endAt: { $gte: now } }); break;
    case 'past': and.push({ endAt: { $lt: now } }); break;
  }
  const sort: Record<string, 1 | -1> =
    q.sort === 'latest' ? { startAt: -1 } : q.sort === 'closing' ? { registrationClosesAt: 1 } : q.sort === 'newest' ? { publishedAt: -1 } : { startAt: 1 };
  const filter = { $and: and };
  const [items, total] = await Promise.all([
    Event.find(filter).sort({ ...sort, _id: 1 }).skip(toSkip(q as any)).limit(q.limit).populate('collegeId', 'name code logoUrl').lean(),
    Event.countDocuments(filter),
  ]);
  return { items: items.map(toCatalogEvent), meta: buildMeta(q.page, q.limit, total) };
}

export async function getCatalogEvent(viewer: Viewer, key: string) {
  const query = mongoose.isValidObjectId(key) ? { $or: [{ _id: key }, { slug: key }] } : { slug: key };
  const event: any = await Event.findOne({ $and: [catalogAccess(viewer), query] })
    .populate('collegeId', 'name code logoUrl')
    .populate('eligibleCollegeIds', 'name code');
  if (!event) throw Errors.notFound('Event not found');

  const base = toCatalogEvent(event.toObject());
  const manager = viewer ? canManage(viewer, event) : false;
  let registration: any = null;
  let team: any = null;
  if (viewer?.role === 'student') {
    registration = await Registration.findOne({ eventId: event._id, userId: viewer.userId });
    if (registration && !['confirmed', 'waitlisted'].includes(registration.status)) registration = registration.status === 'cancelled' || registration.status === 'rejected' ? registration : null;
    team = await Team.findOne({ eventId: event._id, status: { $ne: 'disbanded' }, members: { $elemMatch: { userId: viewer.userId, status: 'accepted' } } }).select('name status leaderId');
  }
  const active = registration && ['confirmed', 'waitlisted'].includes(registration.status);
  let waitlistPosition: number | null = null;
  if (registration?.status === 'waitlisted') {
    waitlistPosition = (await Registration.countDocuments({ eventId: event._id, status: 'waitlisted', $or: [{ registeredAt: { $lt: registration.registeredAt } }, { registeredAt: registration.registeredAt, _id: { $lt: registration._id } }] })) + 1;
  }
  const eligibility = checkEligibility(event, viewer ? { role: viewer.role, collegeId: viewer.collegeId } : null);

  return {
    ...base,
    description: event.description ?? '',
    venue: { name: event.venue?.name ?? null, address: event.venue?.address ?? null },
    // The meeting link is only shared with people who hold a confirmed seat and with the organizers.
    meetingUrl: manager || registration?.status === 'confirmed' ? event.meetingUrl ?? null : null,
    eligibleColleges: (event.eligibleCollegeIds ?? []).map((c: any) => ({ id: String(c._id), name: c.name, code: c.code })),
    viewer: {
      canManage: manager,
      eligibility,
      registration: registration ? { id: registration.id, status: registration.status, waitlistPosition: active ? waitlistPosition : null, teamId: registration.teamId ? String(registration.teamId) : null } : null,
      team: team ? { id: team.id, name: team.name, status: team.status, isLeader: String(team.leaderId) === viewer!.userId } : null,
    },
  };
}
