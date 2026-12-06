import request from 'supertest';
import { Event, User } from '../src/models';
import { API, app, bearer, makeEvent, makeStudent, makeTenant, registerFor, tokenFor, makeUser, type Tenant } from './helpers';

export { API, app, bearer, makeEvent, makeStudent, makeTenant, registerFor, tokenFor, makeUser };
export type { Tenant };

export const GET = (token: string, url: string, query: Record<string, unknown> = {}) => request(app).get(`${API}${url}`).query(query).set(bearer(token));
export const POST = (token: string, url: string, body: unknown = {}) => request(app).post(`${API}${url}`).set(bearer(token)).send(body as object);
export const PATCH = (token: string, url: string, body: unknown = {}) => request(app).patch(`${API}${url}`).set(bearer(token)).send(body as object);
export const DELETE = (token: string, url: string) => request(app).delete(`${API}${url}`).set(bearer(token));

/** Uploads raw bytes the way the web client does. */
export const upload = (token: string, conversationId: string, name: string, data: Buffer) =>
  request(app).post(`${API}/chat/conversations/${conversationId}/attachments`).set(bearer(token)).set('X-File-Name', encodeURIComponent(name)).set('Content-Type', 'application/octet-stream').send(data);

/** A minimal but valid 1x1 PNG. */
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/** Two students + organizer + admin of one college, plus a second, unrelated college. */
export async function chatWorld() {
  const a = await makeTenant();
  const b = await makeTenant();
  const s2 = await makeStudent(a.college._id);
  const s3 = await makeStudent(a.college._id);
  return { a, b, s2, s3 };
}

export async function openDm(token: string, userId: string) {
  const res = await POST(token, '/chat/conversations/direct', { userId });
  if (res.status !== 200) throw new Error(`openDm failed ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.id as string;
}

export async function send(token: string, conversationId: string, body: string, extra: Record<string, unknown> = {}) {
  return POST(token, `/chat/conversations/${conversationId}/messages`, { body, ...extra });
}

/** An open event with an active chat, organized by `t.organizer`. */
export async function eventWithChat(t: Tenant, overrides: Record<string, unknown> = {}) {
  const ev = await makeEvent(t, overrides);
  const res = await POST(t.t.organizer, `/chat/events/${ev.id}/conversation`);
  if (res.status !== 200) throw new Error(`event chat failed ${res.status} ${JSON.stringify(res.body)}`);
  return { ev, convId: res.body.data.id as string };
}

/** Registers a student for the event and returns their token. */
export async function registeredStudent(ev: { id?: unknown }, collegeId?: unknown) {
  const s = await makeStudent(collegeId);
  const r = await registerFor(s.token, String(ev.id));
  if (r.status !== 201) throw new Error(`registration failed ${r.status} ${JSON.stringify(r.body)}`);
  return s;
}

export const refreshToken = async (userId: string) => tokenFor((await User.findById(userId))!);
export const eventDoc = (id: string) => Event.findById(id);
