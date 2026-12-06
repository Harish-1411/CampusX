import mongoose from 'mongoose';
import { Certificate, Event } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { scopeFilter } from '../../utils/tenant';
import { canManage } from '../events/manage';

/** Ids of the events an organiser manages in their college (college admins manage all; they get `null` = unrestricted). */
export async function managedEventIds(auth: AuthContext): Promise<mongoose.Types.ObjectId[] | null> {
  if (auth.role !== 'organizer') return null;
  const ids = await Event.find({ collegeId: auth.collegeId, $or: [{ createdBy: auth.userId }, { organizerIds: auth.userId }] }).distinct('_id');
  return ids as mongoose.Types.ObjectId[];
}

/** Filter restricting certificate queries to what the caller may manage. Tenant isolation is applied last by `scopeFilter`. */
export async function staffCertificateFilter(auth: AuthContext, filter: Record<string, any> = {}, narrowTo?: string | null) {
  const managed = await managedEventIds(auth);
  const f = { ...filter };
  if (managed) {
    if (f.eventId) { if (!managed.some((m) => String(m) === String(f.eventId))) f.eventId = { $in: [] }; }
    else f.eventId = { $in: managed };
  }
  return scopeFilter(auth, f, { narrowTo });
}

/** A certificate the caller may see as staff. Other tenants and unassigned organisers get a plain 404. */
export async function loadForStaff(auth: AuthContext, id: string) {
  if (!mongoose.isValidObjectId(id)) throw Errors.notFound('Certificate not found');
  const cert = await Certificate.findOne(scopeFilter(auth, { _id: id }));
  if (!cert) throw Errors.notFound('Certificate not found');
  if (auth.role === 'organizer') {
    const event = await Event.findById(cert.eventId);
    if (!event || !canManage(auth, event)) throw Errors.notFound('Certificate not found');
  }
  return cert;
}

/** A certificate the caller owns (students) or may manage (staff). Anything else is a 404: existence is never revealed. */
export async function loadForViewer(auth: AuthContext, id: string) {
  if (auth.role === 'student') {
    if (!mongoose.isValidObjectId(id)) throw Errors.notFound('Certificate not found');
    const cert = await Certificate.findOne({ _id: id, userId: auth.userId });
    if (!cert) throw Errors.notFound('Certificate not found');
    return { cert, staff: false };
  }
  return { cert: await loadForStaff(auth, id), staff: true };
}
