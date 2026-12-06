import crypto from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { College, Department, Event, User } from '../src/models';
import { hashPassword } from '../src/utils/password';

export const app = createApp();
export const PASSWORD = 'Str0ngPassw0rd!';
export const API = '/api/v1';

export const uid = () => crypto.randomBytes(5).toString('hex');
const code = () => crypto.randomBytes(3).toString('hex').toUpperCase();

export async function makeCollege(overrides: Record<string, unknown> = {}) {
  return College.create({ name: `College ${uid()}`, code: code(), status: 'active', ...overrides });
}

export async function makeUser(opts: { role: string; collegeId?: unknown; status?: string; email?: string; departmentId?: unknown; password?: string; name?: string }) {
  return User.create({
    name: opts.name ?? `User ${uid()}`,
    email: opts.email ?? `${opts.role}.${uid()}@test.example`,
    passwordHash: await hashPassword(opts.password ?? PASSWORD),
    role: opts.role,
    status: opts.status ?? 'active',
    collegeId: opts.collegeId ?? null,
    departmentId: opts.departmentId ?? null,
  });
}

export async function loginRaw(email: string, password = PASSWORD) {
  return request(app).post(`${API}/auth/login`).send({ email, password });
}

export async function tokenFor(user: { email: string }, password = PASSWORD): Promise<string> {
  const res = await loginRaw(user.email, password);
  if (res.status !== 200) throw new Error(`login failed for ${user.email}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.accessToken;
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export function cookiesOf(res: request.Response): string[] {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  return (raw ?? []).map((c) => c.split(';')[0]!);
}

export async function makeSuperAdmin() {
  const user = await makeUser({ role: 'super_admin' });
  return { user, token: await tokenFor(user) };
}

/** A complete tenant: college + department + one user of every college role, each already logged in. */
export async function makeTenant() {
  const college = await makeCollege();
  const dept = await Department.create({ collegeId: college._id, name: `Dept ${uid()}`, code: code() });
  const admin = await makeUser({ role: 'college_admin', collegeId: college._id });
  const organizer = await makeUser({ role: 'organizer', collegeId: college._id });
  const judge = await makeUser({ role: 'judge', collegeId: college._id });
  const student = await makeUser({ role: 'student', collegeId: college._id, departmentId: dept._id });
  const t = {
    admin: await tokenFor(admin),
    organizer: await tokenFor(organizer),
    judge: await tokenFor(judge),
    student: await tokenFor(student),
  };
  return { college, dept, admin, organizer, judge, student, t };
}

// ---------------------------------------------------------------------------
// Slice 2 helpers
// ---------------------------------------------------------------------------
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export type Tenant = Awaited<ReturnType<typeof makeTenant>>;

/** A valid body for POST /events. */
export const eventBody = (o: Record<string, unknown> = {}) => {
  const now = Date.now();
  return {
    title: `Workshop ${uid()}`,
    description: 'A hands-on workshop for students across colleges.',
    category: 'workshop',
    mode: 'offline',
    venue: { name: 'Seminar Hall A' },
    startAt: new Date(now + 10 * DAY).toISOString(),
    endAt: new Date(now + 10 * DAY + 4 * HOUR).toISOString(),
    registrationOpensAt: new Date(now - HOUR).toISOString(),
    registrationClosesAt: new Date(now + 5 * DAY).toISOString(),
    ...o,
  };
};

/** Inserts an event directly (bypassing the API) in any status — for registration/team tests. */
export async function makeEvent(t: { college: { _id: unknown }; organizer: { _id: unknown } }, o: Record<string, unknown> = {}) {
  const now = Date.now();
  return Event.create({
    collegeId: t.college._id, createdBy: t.organizer._id, organizerIds: [t.organizer._id],
    title: `Event ${uid()}`, slug: `ev-${uid()}`, description: 'A sufficiently long description for the event.',
    category: 'workshop', mode: 'offline', venue: { name: 'Hall A' }, visibility: 'public', status: 'registration_open',
    startAt: new Date(now + 10 * DAY), endAt: new Date(now + 10 * DAY + 4 * HOUR),
    registrationOpensAt: new Date(now - HOUR), registrationClosesAt: new Date(now + 5 * DAY),
    ...o,
  });
}

export async function makeStudent(collegeId?: unknown) {
  const user = await makeUser({ role: 'student', collegeId: collegeId ?? null });
  return { user, token: await tokenFor(user) };
}

export const makeStudents = (n: number, collegeId?: unknown) => Promise.all(Array.from({ length: n }, () => makeStudent(collegeId)));

export const registerFor = (token: string, eventId: unknown) =>
  request(app).post(`${API}/registrations`).set(bearer(token)).send({ eventId: String(eventId) });
