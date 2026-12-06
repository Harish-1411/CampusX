import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { Certificate } from '../src/models';
import { settleGamification } from '../src/modules/gamification/tracker';
import { API, app, attend, bearer, completedScenario, issue, makeTenant, session, verify } from './slice7.helpers';

async function issuedCert() {
  const s = await completedScenario(1);
  await attend(s.ev, s.people[0]!.user, await session(s.ev));
  await issue(s.t.t.admin, s.ev.id, { type: 'participation', all: true });
  await settleGamification();
  const cert = (await Certificate.findOne({ userId: s.people[0]!.user._id }))!;
  return { ...s, cert };
}

describe('public certificate verification', () => {
  it('confirms a valid certificate with only the printed facts — no login needed', async () => {
    const { cert, ev, t, people } = await issuedCert();
    const res = await verify(cert.verificationCode);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.data).toEqual({
      status: 'valid', certificateNumber: cert.certificateNumber, type: 'participation', typeLabel: 'Participation', title: 'Certificate of Participation',
      recipientName: people[0]!.user.name, eventName: ev.title, collegeName: t.college.name, issuedAt: cert.issuedAt.toISOString(),
    });
  });

  it('never exposes private data, internal ids or other certificates', async () => {
    const { cert, people, ev, t } = await issuedCert();
    const text = JSON.stringify((await verify(cert.verificationCode)).body);
    for (const secret of [people[0]!.user.email, String(cert._id), String(cert.userId), String(cert.eventId), String(cert.collegeId), String(cert.issuedBy), ev.id, t.college.id, cert.revokeReason ?? 'x-none', 'verificationCode', 'history', 'basis', 'userId', 'rollNumber', '_id']) {
      expect(text, String(secret)).not.toContain(String(secret));
    }
  });

  it('says revoked — without the holder or the internal reason — and can never look valid again', async () => {
    const { cert, t } = await issuedCert();
    await request(app).post(`${API}/certificates/${cert.id}/revoke`).set(bearer(t.t.admin)).send({ reason: 'Confidential: plagiarism finding' });
    const res = await verify(cert.verificationCode);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('revoked');
    expect(res.body.data.message).toMatch(/revoked/i);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('plagiarism');
    expect(text).not.toContain('recipientName');
    expect(res.body.data.eventName).toBeUndefined();
    // Nothing a client does makes it valid again.
    expect((await verify(cert.verificationCode)).body.data.status).toBe('revoked');
  });

  it('marks the old certificate revoked and the replacement valid after a reissue', async () => {
    const { cert, t } = await issuedCert();
    const re = await request(app).post(`${API}/certificates/${cert.id}/reissue`).set(bearer(t.t.admin)).send({ reason: 'Layout correction' });
    expect((await verify(cert.verificationCode)).body.data.status).toBe('revoked');
    expect((await verify(re.body.data.verificationCode)).body.data.status).toBe('valid');
    await settleGamification();
  });

  it('answers not_found identically for unknown and malformed codes', async () => {
    await issuedCert();
    const unknown = await verify('A'.repeat(22));
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual({ success: false, error: { code: 'CERTIFICATE_NOT_FOUND', message: 'No certificate matches this verification code.' }, data: { status: 'not_found' } });
    for (const bad of ['short', 'x'.repeat(23), 'has space in it here!!', '%24where', '{"$ne":null}', '..%2f..%2fetc', 'A'.repeat(22) + '%00']) {
      const r = await verify(bad);
      expect(r.status, bad).toBe(404);
      expect(r.body.data).toEqual({ status: 'not_found' });
    }
    expect((await request(app).get(`${API}/public/certificates/verify/${'A'.repeat(70)}`)).status).toBe(400); // over-long segment rejected by validation
  });

  it('is not discoverable by certificate number, record id, holder name or listing', async () => {
    const { cert, people } = await issuedCert();
    for (const probe of [cert.certificateNumber, cert.id, String(cert.userId), people[0]!.user.name.replace(/\s/g, '')]) {
      expect((await verify(probe)).status, probe).toBe(404);
    }
    for (const path of ['/public/certificates', '/public/certificates/verify', `/public/certificates/${cert.id}`, `/public/certificates/verify?code=${cert.verificationCode}`, `/public/certificates/verify/?q=${cert.certificateNumber}`]) {
      expect((await request(app).get(`${API}${path}`)).status, path).toBe(404);
    }
    expect((await request(app).post(`${API}/public/certificates/verify/${cert.verificationCode}`)).status).toBe(404);
  });

  it('gives a signed-in user of ANOTHER college exactly the same minimal public answer, and no management access', async () => {
    const { cert } = await issuedCert();
    const other = await makeTenant();
    const anon = await verify(cert.verificationCode);
    const asOtherAdmin = await request(app).get(`${API}/public/certificates/verify/${cert.verificationCode}`).set(bearer(other.t.admin));
    expect(asOtherAdmin.status).toBe(200);
    expect(asOtherAdmin.body).toEqual(anon.body);
    expect((await request(app).get(`${API}/certificates/${cert.id}`).set(bearer(other.t.admin))).status).toBe(404);
    expect((await request(app).get(`${API}/certificates`).set(bearer(other.t.admin))).body.meta.total).toBe(0);
  });

  it('keeps every code unique and unguessable across many certificates', async () => {
    const s = await completedScenario(8);
    const sess = await session(s.ev);
    for (const p of s.people) await attend(s.ev, p.user, sess);
    await issue(s.t.t.admin, s.ev.id, { type: 'participation', all: true });
    await settleGamification();
    const certs = await Certificate.find({ eventId: s.ev._id });
    expect(certs).toHaveLength(8);
    expect(new Set(certs.map((c) => c.verificationCode)).size).toBe(8);
    expect(new Set(certs.map((c) => c.certificateNumber)).size).toBe(8);
    for (const c of certs) expect(c.verificationCode).not.toContain(c.certificateNumber.slice(-6));
    // numbers are sequential per college and year; the code is independent of them
    const seqs = certs.map((c) => Number(c.certificateNumber.split('-').pop())).sort((a, b) => a - b);
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('is rate limited per IP to slow enumeration', async () => {
    const limited = createApp({ rateLimitEnabled: true, rateLimits: { verify: { windowMs: 60_000, max: 4 } } });
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await request(limited).get(`${API}/public/certificates/verify/${'B'.repeat(22)}`)).status);
    expect(codes).toEqual([404, 404, 404, 404, 429, 429]);
    const blocked = await request(limited).get(`${API}/public/certificates/verify/${'B'.repeat(22)}`);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
  });
});
