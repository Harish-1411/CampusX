import mongoose from 'mongoose';
import request from 'supertest';
import { Achievement, AttendanceRecord, Certificate, Department, Event, EventSession, Registration, User } from '../src/models';
import { API, DAY, HOUR, app, bearer, makeEvent, makeStudent, makeSuperAdmin, makeTenant, makeUser, tokenFor, type Tenant } from './helpers';
import { clearAnalyticsCache } from '../src/modules/analytics/cache';

export { API, DAY, HOUR, app, bearer, makeEvent, makeStudent, makeSuperAdmin, makeTenant, makeUser, tokenFor, type Tenant };
export const get = (token: string, path: string) => request(app).get(`${API}${path}`).set(bearer(token));
export const send = (method: 'post' | 'patch' | 'delete', token: string, path: string, body?: unknown) => request(app)[method](`${API}${path}`).set(bearer(token)).send(body as any);
export const day = (d: Date) => d.toISOString().slice(0, 10);
export const at = (iso: string) => new Date(iso);
export const fresh = () => clearAnalyticsCache();

/** A student of `t`'s college, with a confirmed registration made at `when`. */
export async function registrant(t: Tenant, ev: any, when: Date, opts: { status?: string; departmentId?: unknown; collegeId?: unknown } = {}) {
  const user = await makeUser({ role: 'student', collegeId: opts.collegeId === undefined ? t.college._id : opts.collegeId, departmentId: opts.departmentId });
  const reg = await Registration.create({ collegeId: ev.collegeId, eventId: ev._id, userId: user._id, participantCollegeId: user.collegeId ?? null, status: opts.status ?? 'confirmed', registeredAt: when });
  return { user, reg };
}

export async function checkIn(ev: any, who: { user: any; reg: any }, when: Date, status: 'present' | 'late' | 'absent' | 'excused' = 'present') {
  let sess = await EventSession.findOne({ eventId: ev._id });
  sess ??= await EventSession.create({ collegeId: ev.collegeId, eventId: ev._id, title: 'Main', startAt: ev.startAt, endAt: ev.endAt, createdBy: ev.createdBy });
  return AttendanceRecord.create({ collegeId: ev.collegeId, eventId: ev._id, sessionId: sess._id, userId: who.user._id, registrationId: who.reg._id, status, method: 'qr', checkedInAt: when, isLate: status === 'late', departmentId: who.user.departmentId ?? null });
}

export async function certificate(ev: any, user: any, issuedAt: Date, extra: Record<string, unknown> = {}) {
  const n = new mongoose.Types.ObjectId().toString();
  return Certificate.create({
    collegeId: ev.collegeId, eventId: ev._id, userId: user._id, certificateNumber: `T-${n}`, verificationCode: `V${n}`, type: 'participation', achievementTitle: 'Participant',
    recipientName: user.name, eventName: ev.title, collegeName: 'C', issuedAt, issuedBy: ev.createdBy, ...extra,
  });
}

export const award = (user: any, collegeId: unknown, when: Date, points: number, extra: Record<string, unknown> = {}) =>
  Achievement.create({ userId: user._id, collegeId, kind: 'points', title: 'Award', points, sourceKey: `t:${new mongoose.Types.ObjectId()}`, awardedAt: when, ...extra });

/** An old, completed event of a tenant, started `startAt`, created `createdAt`. */
export async function pastEvent(t: Tenant, startAt: Date, extra: Record<string, unknown> = {}) {
  return makeEvent(t, { status: 'completed', startAt, endAt: new Date(+startAt + 4 * HOUR), createdAt: new Date(+startAt - 10 * DAY), registrationOpensAt: new Date(+startAt - 9 * DAY), registrationClosesAt: new Date(+startAt - DAY), ...extra });
}
export { Department, Event, User };
