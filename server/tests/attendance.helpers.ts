import crypto from 'node:crypto';
import request from 'supertest';
import { Event, QrCredential } from '../src/models';
import { API, HOUR, app, bearer, makeEvent, makeStudent, makeTenant, makeUser, registerFor, tokenFor, type Tenant } from './helpers';

export const MIN = 60_000;
export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export interface Person { user: any; token: string }

/** Moves an event into "ongoing" with a chosen schedule. Passes are issued AFTER this so their validity matches the real schedule. */
export async function startEvent(ev: any, o: { startMinAgo?: number; endHoursAhead?: number; extra?: Record<string, unknown> } = {}) {
  await Event.updateOne({ _id: ev._id }, { $set: { status: 'ongoing', startAt: new Date(Date.now() - (o.startMinAgo ?? 5) * MIN), endAt: new Date(Date.now() + (o.endHoursAhead ?? 3) * HOUR), ...o.extra } });
  return (await Event.findById(ev._id))!;
}

/** A tenant, an event, and N students already registered (via the real API) — the event is still registration_open. */
export async function scenario(n = 2, evOpts: Record<string, unknown> = {}) {
  const t = await makeTenant();
  const ev = await makeEvent(t, evOpts);
  const people: Person[] = [];
  for (let i = 0; i < n; i++) {
    const s = await makeStudent(t.college._id);
    const r = await registerFor(s.token, ev.id);
    if (r.status !== 201) throw new Error(`registration failed: ${JSON.stringify(r.body)}`);
    people.push(s);
  }
  return { t, ev, people };
}

export const getPass = (token: string, eventId: string) => request(app).post(`${API}/attendance/events/${eventId}/qr`).set(bearer(token)).send({});
export const myPass = (token: string, eventId: string) => request(app).get(`${API}/attendance/events/${eventId}/my-pass`).set(bearer(token));
export const scan = (token: string, eventId: string, body: Record<string, unknown>) => request(app).post(`${API}/attendance/events/${eventId}/scan`).set(bearer(token)).send(body);
export const tokenOf = async (p: Person, eventId: string): Promise<string> => (await getPass(p.token, eventId)).body.data.pass && (await myPass(p.token, eventId)).body.data.pass.token;
export const credOf = (userId: unknown, eventId: unknown) => QrCredential.findOne({ userId, eventId }).select('+tokenHash +retiredHashes');

export { API, app, bearer, makeEvent, makeStudent, makeTenant, makeUser, registerFor, tokenFor, type Tenant };
