import mongoose from 'mongoose';
import request from 'supertest';
import { AttendanceRecord, Event, EventSession, Registration } from '../src/models';
import { API, DAY, HOUR, app, bearer, makeEvent, makeStudent, makeTenant, makeUser, tokenFor, type Tenant } from './helpers';

export { API, DAY, HOUR, app, bearer, makeEvent, makeStudent, makeTenant, makeUser, tokenFor, type Tenant };

/** A tenant with a COMPLETED event (so certificates can be issued) and N confirmed registrants. Registrations are inserted directly. */
export async function completedScenario(n = 3, evOpts: Record<string, unknown> = {}) {
  const t = await makeTenant();
  const ev = await makeEvent(t, { status: 'completed', startAt: new Date(Date.now() - 2 * DAY), endAt: new Date(Date.now() - 2 * DAY + 4 * HOUR), ...evOpts });
  const people: { user: any; token: string }[] = [];
  for (let i = 0; i < n; i++) people.push(await register(t, ev));
  return { t, ev, people };
}

export async function register(t: Tenant, ev: any, collegeId: unknown = t.college._id) {
  const s = await makeStudent(collegeId);
  await Registration.create({ collegeId: ev.collegeId, eventId: ev._id, userId: s.user._id, participantCollegeId: collegeId ?? null, status: 'confirmed' });
  return s;
}

/** The single implicit session of an event (created on demand), or an extra named one. */
export async function session(ev: any, title = 'Event attendance', extra: Record<string, unknown> = {}) {
  return EventSession.create({ collegeId: ev.collegeId, eventId: ev._id, title, startAt: ev.startAt, endAt: ev.endAt, createdBy: ev.createdBy, ...extra });
}

/** Writes a verified attendance record the same way the attendance module would. */
export async function attend(ev: any, user: any, sess: any, status: 'present' | 'late' | 'absent' | 'excused' = 'present') {
  const reg = await Registration.findOne({ eventId: ev._id, userId: user._id });
  return AttendanceRecord.create({
    collegeId: ev.collegeId, eventId: ev._id, sessionId: sess._id, userId: user._id, registrationId: reg?._id ?? new mongoose.Types.ObjectId(), status, method: 'qr',
    checkedInAt: new Date(ev.startAt.getTime() + 60_000), isLate: status === 'late',
  });
}

export const issue = (token: string, eventId: string, body: Record<string, unknown>) => request(app).post(`${API}/certificates/events/${eventId}/issue`).set(bearer(token)).send(body);
export const verify = (code: string) => request(app).get(`${API}/public/certificates/verify/${code}`);
export const setEventStatus = (ev: any, status: string) => Event.updateOne({ _id: ev._id }, { $set: { status } });
