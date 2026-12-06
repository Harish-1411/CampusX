import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { env } from '../src/config/env';
import { College, Department, User } from '../src/models';
import { outbox } from '../src/utils/mailer';
import { sha256 } from '../src/utils/crypto';
import { API, PASSWORD, app, bearer, cookiesOf, loginRaw, makeCollege, makeTenant, makeUser, tokenFor, uid } from './helpers';

const CLIENT = { 'X-CampusX-Client': 'web' };
const registerBody = (extra: Record<string, unknown> = {}) => ({ name: 'Asha Student', email: `asha.${uid()}@test.example`, password: PASSWORD, ...extra });

describe('health', () => {
  it('reports ok when the database is connected', async () => {
    const res = await request(app).get(`${API}/health`);
    expect(res.status).toBe(200);
    expect(res.body.data.database).toBe('up');
  });
  it('sets security headers and hides the framework', async () => {
    const res = await request(app).get(`${API}/health`);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-request-id']).toBeTruthy();
  });
});

describe('registration', () => {
  it('creates a student, returns tokens and never leaks secrets', async () => {
    const res = await request(app).post(`${API}/auth/register`).send(registerBody());
    expect(res.status).toBe(201);
    expect(res.body.data.user.role).toBe('student');
    expect(res.body.data.accessToken).toBeTruthy();
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0]!;
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('cx_refresh=');
    const serialised = JSON.stringify(res.body);
    for (const secret of ['passwordHash', 'refreshTokens', 'tokenVersion', 'isBootstrapAdmin']) expect(serialised).not.toContain(secret);
  });

  it.each([
    ['role', { role: 'super_admin' }],
    ['status', { status: 'active' }],
    ['points', { points: 9999 }],
    ['isBootstrapAdmin', { isBootstrapAdmin: true }],
  ])('rejects client-supplied privileged field "%s" (mass-assignment / privilege escalation)', async (_name, extra) => {
    const res = await request(app).post(`${API}/auth/register`).send(registerBody(extra));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('enforces the password policy', async () => {
    for (const password of ['short1A', 'alllowercase123', 'ALLUPPERCASE123', 'NoDigitsHereAtAll']) {
      const res = await request(app).post(`${API}/auth/register`).send(registerBody({ password }));
      expect(res.status).toBe(400);
    }
  });

  it('rejects duplicate e-mail addresses regardless of case', async () => {
    const body = registerBody();
    expect((await request(app).post(`${API}/auth/register`).send(body)).status).toBe(201);
    const dup = await request(app).post(`${API}/auth/register`).send({ ...body, email: body.email.toUpperCase() });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('only allows registering into active colleges and their own departments', async () => {
    const active = await makeCollege();
    const pending = await makeCollege({ status: 'pending' });
    const otherDept = await Department.create({ collegeId: (await makeCollege())._id, name: 'Other', code: 'OTH' });
    const dept = await Department.create({ collegeId: active._id, name: 'Mine', code: 'MINE' });

    expect((await request(app).post(`${API}/auth/register`).send(registerBody({ collegeId: pending.id }))).status).toBe(400);
    expect((await request(app).post(`${API}/auth/register`).send(registerBody({ collegeId: '64b000000000000000000000' }))).status).toBe(400);
    expect((await request(app).post(`${API}/auth/register`).send(registerBody({ collegeId: active.id, departmentId: otherDept.id }))).status).toBe(400);
    const ok = await request(app).post(`${API}/auth/register`).send(registerBody({ collegeId: active.id, departmentId: dept.id }));
    expect(ok.status).toBe(201);
    expect(ok.body.data.user.collegeId).toBe(active.id);
  });
});

describe('login', () => {
  it('signs in with valid credentials', async () => {
    const user = await makeUser({ role: 'student' });
    const res = await loginRaw(user.email);
    expect(res.status).toBe(200);
    expect(res.body.data.user.id).toBe(user.id);
    expect(res.body.data.expiresIn).toBe(env.ACCESS_TOKEN_TTL_MINUTES * 60);
  });

  it('gives an identical response for a wrong password and an unknown e-mail (no enumeration)', async () => {
    const user = await makeUser({ role: 'student' });
    const wrong = await loginRaw(user.email, 'Wrong-Password-1');
    const unknown = await loginRaw(`nobody.${uid()}@test.example`, 'Wrong-Password-1');
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
    expect(wrong.body.error.code).toBe(unknown.body.error.code);
  });

  it('locks the account after too many failures, even for the correct password', async () => {
    const user = await makeUser({ role: 'student' });
    for (let i = 0; i < env.MAX_LOGIN_ATTEMPTS; i++) expect((await loginRaw(user.email, 'Wrong-Password-1')).status).toBe(401);
    const locked = await loginRaw(user.email);
    expect(locked.status).toBe(423);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
    await User.updateOne({ _id: user._id }, { $set: { lockUntil: new Date(Date.now() - 1000) } });
    expect((await loginRaw(user.email)).status).toBe(200);
  });

  it('blocks suspended and pending accounts', async () => {
    const suspended = await makeUser({ role: 'student', status: 'suspended' });
    const pending = await makeUser({ role: 'student', status: 'pending_approval' });
    const a = await loginRaw(suspended.email);
    const b = await loginRaw(pending.email);
    expect(a.status).toBe(403);
    expect(a.body.error.code).toBe('ACCOUNT_SUSPENDED');
    expect(b.status).toBe(403);
    expect(b.body.error.code).toBe('ACCOUNT_PENDING');
  });

  it('blocks users of a suspended college', async () => {
    const college = await makeCollege({ status: 'suspended' });
    const user = await makeUser({ role: 'organizer', collegeId: college._id });
    const res = await loginRaw(user.email);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('COLLEGE_INACTIVE');
  });

  it('rejects malformed payloads', async () => {
    expect((await request(app).post(`${API}/auth/login`).send({ email: 'not-an-email', password: 'x' })).status).toBe(400);
    expect((await request(app).post(`${API}/auth/login`).send({ email: { $ne: null }, password: { $ne: null } })).status).toBe(400); // NoSQL operator injection
    expect((await request(app).post(`${API}/auth/login`).set('Content-Type', 'application/json').send('{bad json')).status).toBe(400);
  });
});

describe('access tokens', () => {
  it('requires a bearer token', async () => {
    expect((await request(app).get(`${API}/auth/me`)).status).toBe(401);
    expect((await request(app).get(`${API}/auth/me`).set('Authorization', 'Basic abc')).status).toBe(401);
    expect((await request(app).get(`${API}/auth/me`).set(bearer('garbage'))).status).toBe(401);
  });

  it('rejects tokens signed with another secret, expired tokens and alg=none tokens', async () => {
    const user = await makeUser({ role: 'student' });
    const claims = { sub: user.id, tv: 0 };
    const opts = { issuer: 'campusx', audience: 'campusx-api' } as const;
    const forged = jwt.sign(claims, 'x'.repeat(48), { ...opts, expiresIn: 300 });
    const expired = jwt.sign(claims, env.jwtAccessSecret, { ...opts, expiresIn: -10 });
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ ...claims, iss: 'campusx', aud: 'campusx-api' })).toString('base64url')}.`;
    for (const t of [forged, expired, none]) expect((await request(app).get(`${API}/auth/me`).set(bearer(t))).status).toBe(401);
  });

  it('ignores role / college claims inside a token (authorisation always comes from the database)', async () => {
    const user = await makeUser({ role: 'student' });
    const forged = jwt.sign({ sub: user.id, tv: 0, role: 'super_admin', collegeId: 'x' }, env.jwtAccessSecret, { issuer: 'campusx', audience: 'campusx-api', expiresIn: 300 });
    expect((await request(app).get(`${API}/colleges`).set(bearer(forged))).status).toBe(403);
  });

  it('returns the current user with their college', async () => {
    const t = await makeTenant();
    const res = await request(app).get(`${API}/auth/me`).set(bearer(t.t.student));
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe(t.student.email);
    expect(res.body.data.college.id).toBe(t.college.id);
  });
});

describe('refresh tokens & sessions', () => {
  it('rotates the refresh token on every use', async () => {
    const user = await makeUser({ role: 'student' });
    const login = await loginRaw(user.email);
    const first = cookiesOf(login);
    const refreshed = await request(app).post(`${API}/auth/refresh`).set(CLIENT).set('Cookie', first);
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.data.accessToken).toBeTruthy();
    expect(cookiesOf(refreshed)[0]).not.toBe(first[0]);
  });

  it('requires the custom client header (CSRF defence)', async () => {
    const user = await makeUser({ role: 'student' });
    const cookies = cookiesOf(await loginRaw(user.email));
    expect((await request(app).post(`${API}/auth/refresh`).set('Cookie', cookies)).status).toBe(403);
  });

  it('detects refresh-token reuse and revokes every session of the user', async () => {
    const user = await makeUser({ role: 'student' });
    const c1 = cookiesOf(await loginRaw(user.email));
    const r2 = await request(app).post(`${API}/auth/refresh`).set(CLIENT).set('Cookie', c1);
    const c2 = cookiesOf(r2);
    // Age the rotation beyond the benign-race grace period.
    await User.updateOne({ _id: user._id }, { $set: { 'refreshTokens.$[].usedAt': new Date(Date.now() - 60_000) } });
    const replay = await request(app).post(`${API}/auth/refresh`).set(CLIENT).set('Cookie', c1);
    expect(replay.status).toBe(401);
    const afterTheft = await request(app).post(`${API}/auth/refresh`).set(CLIENT).set('Cookie', c2);
    expect(afterTheft.status).toBe(401); // the legitimate descendant is revoked too
    expect((await request(app).get(`${API}/auth/me`).set(bearer(r2.body.data.accessToken))).status).toBe(401);
  });

  it('logout invalidates the refresh token', async () => {
    const user = await makeUser({ role: 'student' });
    const cookies = cookiesOf(await loginRaw(user.email));
    expect((await request(app).post(`${API}/auth/logout`).set(CLIENT).set('Cookie', cookies)).status).toBe(200);
    expect((await request(app).post(`${API}/auth/refresh`).set(CLIENT).set('Cookie', cookies)).status).toBe(401);
  });

  it('logout-all revokes access tokens and refresh tokens everywhere', async () => {
    const user = await makeUser({ role: 'student' });
    const a = await loginRaw(user.email);
    const b = await loginRaw(user.email);
    expect((await request(app).post(`${API}/auth/logout-all`).set(bearer(a.body.data.accessToken))).status).toBe(200);
    expect((await request(app).get(`${API}/auth/me`).set(bearer(b.body.data.accessToken))).status).toBe(401);
    expect((await request(app).post(`${API}/auth/refresh`).set(CLIENT).set('Cookie', cookiesOf(b))).status).toBe(401);
  });

  it('expires refresh tokens', async () => {
    const user = await makeUser({ role: 'student' });
    const cookies = cookiesOf(await loginRaw(user.email));
    await User.updateOne({ _id: user._id }, { $set: { 'refreshTokens.$[].expiresAt': new Date(Date.now() - 1000) } });
    expect((await request(app).post(`${API}/auth/refresh`).set(CLIENT).set('Cookie', cookies)).status).toBe(401);
  });

  it('does not refresh sessions of suspended users', async () => {
    const user = await makeUser({ role: 'student' });
    const cookies = cookiesOf(await loginRaw(user.email));
    await User.updateOne({ _id: user._id }, { $set: { status: 'suspended' } });
    expect((await request(app).post(`${API}/auth/refresh`).set(CLIENT).set('Cookie', cookies)).status).toBe(403);
  });

  it('stores only hashes of refresh tokens', async () => {
    const user = await makeUser({ role: 'student' });
    const login = await loginRaw(user.email);
    const raw = cookiesOf(login)[0]!.split('=')[1]!;
    const stored = await User.findById(user._id).select('+refreshTokens');
    expect(stored!.refreshTokens.some((t) => t.tokenHash === sha256(raw))).toBe(true);
    expect(JSON.stringify(stored!.refreshTokens)).not.toContain(raw);
  });
});

describe('password change', () => {
  it('requires the current password and revokes older sessions', async () => {
    const user = await makeUser({ role: 'student' });
    const old = await tokenFor(user);
    const wrong = await request(app).post(`${API}/auth/change-password`).set(bearer(old)).send({ currentPassword: 'Nope-Nope-1', newPassword: 'N3wPassword!!' });
    expect(wrong.status).toBe(400);

    const ok = await request(app).post(`${API}/auth/change-password`).set(bearer(old)).send({ currentPassword: PASSWORD, newPassword: 'N3wPassword!!' });
    expect(ok.status).toBe(200);
    expect((await request(app).get(`${API}/auth/me`).set(bearer(old))).status).toBe(401);
    expect((await request(app).get(`${API}/auth/me`).set(bearer(ok.body.data.accessToken))).status).toBe(200);
    expect((await loginRaw(user.email, PASSWORD)).status).toBe(401);
    expect((await loginRaw(user.email, 'N3wPassword!!')).status).toBe(200);
  });
});

describe('password reset', () => {
  const tokenFromMail = (to: string) => {
    const mail = [...outbox].reverse().find((m) => m.to === to)!;
    return /token=([\w-]+)/.exec(mail.text)![1]!;
  };

  it('answers identically for known and unknown e-mail addresses', async () => {
    const user = await makeUser({ role: 'student' });
    const known = await request(app).post(`${API}/auth/forgot-password`).send({ email: user.email });
    const before = outbox.length;
    const unknown = await request(app).post(`${API}/auth/forgot-password`).send({ email: `ghost.${uid()}@test.example` });
    expect(known.status).toBe(202);
    expect(unknown.status).toBe(202);
    expect(known.body).toEqual(unknown.body);
    expect(outbox.length).toBe(before); // nothing sent for the unknown address
  });

  it('resets the password once, then invalidates the token and all sessions', async () => {
    const user = await makeUser({ role: 'student' });
    const session = await tokenFor(user);
    await request(app).post(`${API}/auth/forgot-password`).send({ email: user.email });
    const token = tokenFromMail(user.email);

    const weak = await request(app).post(`${API}/auth/reset-password`).send({ token, newPassword: 'weak' });
    expect(weak.status).toBe(400);
    const ok = await request(app).post(`${API}/auth/reset-password`).send({ token, newPassword: 'Br4ndNewPass!!' });
    expect(ok.status).toBe(200);
    expect((await request(app).post(`${API}/auth/reset-password`).send({ token, newPassword: 'An0therPass!!' })).status).toBe(400); // single use
    expect((await request(app).get(`${API}/auth/me`).set(bearer(session))).status).toBe(401);
    expect((await loginRaw(user.email, 'Br4ndNewPass!!')).status).toBe(200);
  });

  it('rejects expired reset tokens and stores only the hash', async () => {
    const user = await makeUser({ role: 'student' });
    await request(app).post(`${API}/auth/forgot-password`).send({ email: user.email });
    const token = tokenFromMail(user.email);
    const stored = await User.findById(user._id).select('+passwordResetTokenHash');
    expect(stored!.passwordResetTokenHash).toBe(sha256(token));
    await User.updateOne({ _id: user._id }, { $set: { passwordResetExpires: new Date(Date.now() - 1000) } });
    expect((await request(app).post(`${API}/auth/reset-password`).send({ token, newPassword: 'Br4ndNewPass!!' })).status).toBe(400);
  });
});
