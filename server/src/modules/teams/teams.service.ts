import crypto from 'node:crypto';
import type { Request } from 'express';
import mongoose, { type ClientSession } from 'mongoose';
import { Event, Registration, Team, User } from '../../models';
import { withTransaction } from '../../config/db';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { recordAudit } from '../audit/audit.service';
import { notify } from '../notifications/notify';
import { checkEligibility } from '../events/eligibility';
import { canManage, loadManaged } from '../events/events.service';
import {
  ACTIVE, announcePromotions, eligibilityError, loadEventForStudent, promoteWaitlist, releaseRegistration, reserveSeat,
} from '../registrations/registrations.service';

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no look-alike characters (0/O, 1/I/L)
const newJoinCode = () => Array.from(crypto.randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join('');

const accepted = (team: any) => team.members.filter((m: any) => m.status === 'accepted').length;
const readiness = (team: any, event: any) => (accepted(team) >= (event.teamSize?.min ?? 1) ? 'ready' : 'forming');

async function loadTeamEvent(auth: AuthContext, eventId: string) {
  const event = await loadEventForStudent(auth, eventId);
  const e = checkEligibility(event, { role: auth.role, collegeId: auth.collegeId });
  if (!e.ok) throw eligibilityError(e);
  if (event.participationType !== 'team') throw Errors.badRequest('This event is for individual participants', { code: 'NOT_A_TEAM_EVENT' });
  return event;
}

async function leaderTeam(auth: AuthContext, teamId: string, select = '') {
  if (!mongoose.isValidObjectId(teamId)) throw Errors.notFound();
  const team = await Team.findOne({ _id: teamId, leaderId: auth.userId, status: { $ne: 'disbanded' } }).select(select);
  if (!team) throw Errors.notFound(); // not yours (or no such team): indistinguishable
  return team;
}

// ---------------------------------------------------------------------------
export async function createTeam(auth: AuthContext, input: { eventId: string; name: string }, req: Request) {
  const event = await loadTeamEvent(auth, input.eventId);
  const teamId = new mongoose.Types.ObjectId();
  try {
    await withTransaction(async (session) => {
      const now = new Date();
      await Team.create([{
        _id: teamId, collegeId: event.collegeId, eventId: event._id, name: input.name, leaderId: auth.userId,
        members: [{ userId: auth.userId, status: 'accepted', invitedAt: now, respondedAt: now }],
        status: (event.teamSize?.min ?? 1) <= 1 ? 'ready' : 'forming', joinCode: newJoinCode(),
      }], { session });
      await reserveSeat({ eventId: event._id, userId: auth.userId, participantCollegeId: auth.collegeId, teamId, session });
      await recordAudit({ req, collegeId: String(event.collegeId), action: 'team.create', entityType: 'Team', entityId: String(teamId), metadata: { eventId: event.id, name: input.name }, session });
    });
  } catch (err: any) {
    if (err?.code === 11000 && err.keyPattern?.nameKey) throw Errors.conflict('A team with this name already exists for this event', 'TEAM_NAME_TAKEN');
    throw err;
  }
  return getTeam(auth, String(teamId));
}

/** Adds the caller to a team (via invitation or join code) and registers them for the event, atomically. */
async function acceptMember(teamId: unknown, auth: AuthContext, how: 'code' | 'invite', session: ClientSession) {
  const team = await Team.findById(teamId).session(session); // read INSIDE the transaction: re-read on every retry
  if (!team || team.status === 'disbanded') throw Errors.conflict('This team no longer exists', 'TEAM_DISBANDED');
  const event = await Event.findById(team.eventId).session(session);
  if (!event) throw Errors.notFound();
  const eligibility = checkEligibility(event, { role: auth.role, collegeId: auth.collegeId });
  if (!eligibility.ok) throw eligibilityError(eligibility);

  const entry = team.members.find((m) => String(m.userId) === auth.userId);
  if (how === 'invite' && entry?.status !== 'invited') throw Errors.notFound('No pending invitation for this team');
  if (how === 'code' && entry?.status === 'removed') throw Errors.forbidden('You were removed from this team');
  if (entry?.status === 'accepted') throw Errors.conflict('You are already in this team', 'ALREADY_MEMBER');
  if (accepted(team) >= (event.teamSize?.max ?? 1)) throw Errors.conflict('This team is already full', 'TEAM_FULL');

  const seat = await reserveSeat({ eventId: team.eventId, userId: auth.userId, participantCollegeId: auth.collegeId, teamId: team._id, session });
  const now = new Date();
  if (entry) {
    entry.status = 'accepted';
    entry.respondedAt = now;
  } else {
    team.members.push({ userId: auth.userId as any, status: 'accepted', invitedAt: now, respondedAt: now });
  }
  team.status = readiness(team, event) as any;
  await team.save({ session });
  return { team, event, outcome: seat.outcome };
}

export async function joinByCode(auth: AuthContext, code: string, req: Request) {
  const found = await Team.findOne({ joinCode: code.toUpperCase(), status: { $ne: 'disbanded' } }).select('_id');
  if (!found) throw Errors.notFound('No team matches that code');
  const out = await withTransaction(async (session) => {
    const r = await acceptMember(found._id, auth, 'code', session);
    await recordAudit({ req, collegeId: String(r.team.collegeId), action: 'team.join', entityType: 'Team', entityId: r.team.id, metadata: { via: 'code', outcome: r.outcome }, session });
    return r;
  });
  return { team: await getTeam(auth, out.team.id), outcome: out.outcome };
}

export async function respondToInvitation(auth: AuthContext, teamId: string, accept: boolean, req: Request) {
  if (!mongoose.isValidObjectId(teamId)) throw Errors.notFound();
  if (!accept) {
    const res = await Team.updateOne(
      { _id: teamId, members: { $elemMatch: { userId: auth.userId, status: 'invited' } } },
      { $set: { 'members.$.status': 'declined', 'members.$.respondedAt': new Date() } },
    );
    if (res.matchedCount === 0) throw Errors.notFound('No pending invitation for this team');
    return { declined: true };
  }
  const out = await withTransaction(async (session) => {
    const r = await acceptMember(teamId, auth, 'invite', session);
    await recordAudit({ req, collegeId: String(r.team.collegeId), action: 'team.join', entityType: 'Team', entityId: r.team.id, metadata: { via: 'invitation', outcome: r.outcome }, session });
    return r;
  });
  return { team: await getTeam(auth, out.team.id), outcome: out.outcome };
}

export async function inviteMember(auth: AuthContext, teamId: string, email: string, req: Request) {
  const base = await leaderTeam(auth, teamId);
  const event = await Event.findById(base.eventId);
  if (!event) throw Errors.notFound();
  const self = checkEligibility(event, { role: auth.role, collegeId: auth.collegeId });
  if (!self.ok) throw eligibilityError(self);

  const target = await User.findOne({ email, role: 'student', status: 'active' });
  if (!target || target.id === auth.userId) throw Errors.notFound('No eligible student account was found for that email');
  const targetEligibility = checkEligibility(event, { role: 'student', collegeId: target.collegeId ? String(target.collegeId) : null });
  if (!targetEligibility.ok) throw Errors.conflict('That student is not eligible for this event', 'NOT_ELIGIBLE');
  if (await Registration.exists({ eventId: event._id, userId: target._id, status: { $in: ACTIVE as unknown as string[] } })) {
    throw Errors.conflict('That student is already registered for this event', 'ALREADY_REGISTERED');
  }

  await withTransaction(async (session) => {
    const team = await Team.findById(base._id).session(session);
    if (!team || team.status === 'disbanded') throw Errors.conflict('This team no longer exists', 'TEAM_DISBANDED');
    const entry = team.members.find((m) => String(m.userId) === target.id);
    if (entry?.status === 'invited') throw Errors.conflict('This student has already been invited', 'ALREADY_INVITED');
    if (entry?.status === 'accepted') throw Errors.conflict('This student is already in the team', 'ALREADY_MEMBER');
    const taken = team.members.filter((m) => m.status === 'accepted' || m.status === 'invited').length;
    if (taken >= (event.teamSize?.max ?? 1)) throw Errors.conflict('The team has no free places left (pending invitations count)', 'TEAM_FULL');
    if (entry) { entry.status = 'invited'; entry.invitedAt = new Date(); entry.respondedAt = undefined as any; }
    else team.members.push({ userId: target._id as any, status: 'invited', invitedAt: new Date() } as any);
    await team.save({ session });
    await recordAudit({ req, collegeId: String(team.collegeId), action: 'team.invite', entityType: 'Team', entityId: team.id, metadata: { invitee: target.id }, session });
  });
  await notify([{
    userId: target._id, collegeId: target.collegeId, type: 'team_invitation', email: target.email, link: '/app/teams',
    title: `${auth.name} invited you to team "${base.name}"`,
    message: `You have been invited to join team "${base.name}" for "${event.title}". Sign in to CampusX and open My teams to accept.`,
  }]);
  return { invited: true };
}

/**
 * Removes a member from a team and releases their registration (all in the caller's transaction).
 * Removing the LEADER disbands the whole team. Returns promoted waitlist registrations.
 */
export async function removeMemberInternal(a: {
  teamId: unknown; userId: string; memberStatus: 'removed' | 'declined'; registrationStatus: 'cancelled' | 'rejected'; reason?: string; session: ClientSession;
}) {
  const { session } = a;
  const team = await Team.findById(a.teamId).session(session);
  if (!team) throw Errors.notFound();
  if (String(team.leaderId) === a.userId) return disbandInternal(team, a.registrationStatus, a.reason, session);

  const entry = team.members.find((m) => String(m.userId) === a.userId);
  if (!entry || !['accepted', 'invited'].includes(entry.status)) throw Errors.notFound('That person is not in this team');
  const wasAccepted = entry.status === 'accepted';
  entry.status = a.memberStatus;
  entry.respondedAt = new Date();
  const event = await Event.findById(team.eventId).select('teamSize').session(session);
  team.status = readiness(team, event) as any;
  await team.save({ session });

  const promoted: any[] = [];
  if (wasAccepted) {
    const reg = await Registration.findOne({ eventId: team.eventId, userId: a.userId, status: { $in: ACTIVE as unknown as string[] } }).session(session);
    if (reg) await releaseRegistration(reg._id, a.registrationStatus, a.reason, session, { promote: false });
    promoted.push(...(await promoteWaitlist(team.eventId, session)));
  }
  return promoted;
}

async function disbandInternal(team: any, regStatus: 'cancelled' | 'rejected', reason: string | undefined, session: ClientSession) {
  team.status = 'disbanded';
  await team.save({ session });
  const regs = await Registration.find({ eventId: team.eventId, teamId: team._id, status: { $in: ACTIVE as unknown as string[] } }).session(session);
  for (const r of regs) await releaseRegistration(r._id, regStatus, reason ?? 'Team disbanded', session, { promote: false });
  return promoteWaitlist(team.eventId, session);
}

async function assertEventNotStarted(eventId: unknown) {
  const ev = await Event.findById(eventId).select('status title slug');
  if (!ev || !['registration_open', 'published', 'approved'].includes(ev.status)) {
    throw Errors.conflict('The event has already started or finished, so the team can no longer change', 'EVENT_STARTED');
  }
  return ev;
}

export async function leaveTeam(auth: AuthContext, teamId: string, req: Request) {
  if (!mongoose.isValidObjectId(teamId)) throw Errors.notFound();
  const team = await Team.findOne({ _id: teamId, status: { $ne: 'disbanded' }, members: { $elemMatch: { userId: auth.userId, status: 'accepted' } } });
  if (!team) throw Errors.notFound();
  if (String(team.leaderId) === auth.userId) throw Errors.badRequest('The team leader cannot leave. Disband the team instead.', { code: 'LEADER_CANNOT_LEAVE' });
  const ev = await assertEventNotStarted(team.eventId);
  const promoted = await withTransaction(async (session) => {
    const p = await removeMemberInternal({ teamId: team._id, userId: auth.userId, memberStatus: 'declined', registrationStatus: 'cancelled', reason: 'Left the team', session });
    await recordAudit({ req, collegeId: String(team.collegeId), action: 'team.leave', entityType: 'Team', entityId: team.id, session });
    return p;
  });
  await announcePromotions(ev, promoted);
  return { left: true };
}

export async function removeMember(auth: AuthContext, teamId: string, userId: string, req: Request) {
  const team = await leaderTeam(auth, teamId);
  if (userId === auth.userId) throw Errors.badRequest('Use "Disband team" to remove yourself as leader');
  const ev = await assertEventNotStarted(team.eventId);
  const promoted = await withTransaction(async (session) => {
    const p = await removeMemberInternal({ teamId: team._id, userId, memberStatus: 'removed', registrationStatus: 'cancelled', reason: 'Removed by the team leader', session });
    await recordAudit({ req, collegeId: String(team.collegeId), action: 'team.remove_member', entityType: 'Team', entityId: team.id, metadata: { userId }, session });
    return p;
  });
  await announcePromotions(ev, promoted);
  return { removed: true };
}

export async function disbandTeam(auth: AuthContext, teamId: string, req: Request) {
  const base = await leaderTeam(auth, teamId);
  const ev = await assertEventNotStarted(base.eventId);
  const promoted = await withTransaction(async (session) => {
    const team = await Team.findById(base._id).session(session);
    if (!team || team.status === 'disbanded') throw Errors.conflict('This team is already disbanded', 'TEAM_DISBANDED');
    const p = await disbandInternal(team, 'cancelled', 'Team disbanded by its leader', session);
    await recordAudit({ req, collegeId: String(team.collegeId), action: 'team.disband', entityType: 'Team', entityId: team.id, session });
    return p;
  });
  await announcePromotions(ev, promoted);
  return { disbanded: true };
}

export async function regenerateCode(auth: AuthContext, teamId: string, req: Request) {
  const team = await leaderTeam(auth, teamId);
  for (let i = 0; i < 5; i++) {
    try {
      const code = newJoinCode();
      await Team.updateOne({ _id: team._id }, { $set: { joinCode: code } });
      await recordAudit({ req, collegeId: String(team.collegeId), action: 'team.regenerate_code', entityType: 'Team', entityId: team.id });
      return { joinCode: code };
    } catch (err: any) {
      if (err?.code !== 11000) throw err;
    }
  }
  throw new Error('Could not allocate a join code');
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------
function present(team: any, viewerId: string | null) {
  const isLeader = viewerId !== null && String(team.leaderId?._id ?? team.leaderId) === viewerId;
  const me = viewerId ? team.members.find((m: any) => String(m.userId?._id ?? m.userId) === viewerId) : null;
  const ev = team.eventId && team.eventId.title ? team.eventId : null;
  return {
    id: team.id, name: team.name, status: team.status, isLeader, myStatus: me?.status ?? null,
    leader: team.leaderId?.name ? { id: String(team.leaderId._id), name: team.leaderId.name } : null,
    acceptedCount: accepted(team),
    // Only the leader ever receives the join code.
    joinCode: isLeader ? team.joinCode ?? null : null,
    members: team.members.map((m: any) => ({
      userId: String(m.userId?._id ?? m.userId), name: m.userId?.name ?? null, email: isLeader || viewerId === null ? m.userId?.email ?? null : null,
      status: m.status, invitedAt: m.invitedAt, respondedAt: m.respondedAt ?? null,
    })),
    event: ev ? { id: String(ev._id), slug: ev.slug, title: ev.title, status: ev.status, startAt: ev.startAt, registrationClosesAt: ev.registrationClosesAt, teamSize: ev.teamSize ? { min: ev.teamSize.min, max: ev.teamSize.max } : null } : { id: String(team.eventId) },
  };
}

const EVENT_FIELDS = 'title slug status startAt registrationClosesAt teamSize collegeId';

export async function getTeam(auth: AuthContext, teamId: string) {
  if (!mongoose.isValidObjectId(teamId)) throw Errors.notFound();
  const team: any = await Team.findById(teamId).select('+joinCode').populate('members.userId', 'name email').populate('leaderId', 'name').populate('eventId', EVENT_FIELDS);
  if (!team) throw Errors.notFound();
  const member = team.members.some((m: any) => String(m.userId._id) === auth.userId);
  // Participants see their own team; organizers see teams of events they manage. Everyone else gets a 404.
  if (!member && !(await isEventManager(auth, team))) throw Errors.notFound();
  const out = present(team, auth.userId);
  if (!member) out.joinCode = null;
  return out;
}

async function isEventManager(auth: AuthContext, team: any) {
  if (!['organizer', 'college_admin'].includes(auth.role)) return false;
  const ev = await Event.findById(team.eventId._id ?? team.eventId).select('collegeId createdBy organizerIds');
  return !!ev && canManage(auth, ev);
}

export async function myTeams(auth: AuthContext) {
  const teams = await Team.find({ status: { $ne: 'disbanded' }, members: { $elemMatch: { userId: auth.userId, status: { $in: ['accepted', 'invited'] } } } })
    .select('+joinCode').sort({ updatedAt: -1 }).limit(100)
    .populate('members.userId', 'name email').populate('leaderId', 'name').populate('eventId', EVENT_FIELDS);
  return teams.map((t) => present(t, auth.userId));
}

export async function listEventTeams(auth: AuthContext, eventId: string) {
  const event = await loadManaged(auth, eventId);
  const teams = await Team.find({ eventId: event._id }).sort({ createdAt: 1 }).populate('members.userId', 'name email').populate('leaderId', 'name');
  return teams.map((t) => ({ ...present(t, null), joinCode: null }));
}
