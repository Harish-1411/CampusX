import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { env } from '../src/config/env';
import { AuditLog, User } from '../src/models';
import { API, PASSWORD, app, loginRaw, uid } from './helpers';

const body = (email = `root.${uid()}@test.example`) => ({ name: 'Root Admin', email, password: PASSWORD });
const TOKEN = env.BOOTSTRAP_TOKEN!;

describe('first-admin bootstrap', () => {
  // This test must run first: it needs a database with no Super Admin yet.
  it('lets exactly one of many concurrent requests win (atomic)', async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, () => request(app).post(`${API}/auth/bootstrap`).set('X-Bootstrap-Token', TOKEN).send(body())),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(5);
    expect(await User.countDocuments({ role: 'super_admin' })).toBe(1);
  });

  it('refuses a missing or wrong bootstrap token', async () => {
    expect((await request(app).post(`${API}/auth/bootstrap`).send(body())).status).toBe(403);
    expect((await request(app).post(`${API}/auth/bootstrap`).set('X-Bootstrap-Token', 'wrong'.repeat(10)).send(body())).status).toBe(403);
    const denied = await AuditLog.findOne({ action: 'auth.bootstrap', outcome: 'denied' });
    expect(denied).toBeTruthy();
  });

  it('refuses once the platform is initialised, even with the right token', async () => {
    const res = await request(app).post(`${API}/auth/bootstrap`).set('X-Bootstrap-Token', TOKEN).send(body());
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BOOTSTRAP_COMPLETED');
  });

  it('created a working Super Admin flagged as the bootstrap admin, never exposing the flag', async () => {
    const admin = await User.findOne({ role: 'super_admin' });
    expect(admin!.isBootstrapAdmin).toBe(true);
    expect(admin!.collegeId).toBeNull();
    const login = await loginRaw(admin!.email);
    expect(login.status).toBe(200);
    expect(JSON.stringify(login.body)).not.toContain('isBootstrapAdmin');
  });

  it('is entirely disabled (404) when BOOTSTRAP_TOKEN is not configured on the server', async () => {
    const mutable = env as { BOOTSTRAP_TOKEN?: string };
    const saved = mutable.BOOTSTRAP_TOKEN;
    mutable.BOOTSTRAP_TOKEN = undefined;
    try {
      expect((await request(app).post(`${API}/auth/bootstrap`).set('X-Bootstrap-Token', TOKEN).send(body())).status).toBe(404);
    } finally {
      mutable.BOOTSTRAP_TOKEN = saved;
    }
  });

  it('validates the payload strictly', async () => {
    expect((await request(app).post(`${API}/auth/bootstrap`).set('X-Bootstrap-Token', TOKEN).send({ ...body(), role: 'student' })).status).toBe(400);
    expect((await request(app).post(`${API}/auth/bootstrap`).set('X-Bootstrap-Token', TOKEN).send({ ...body(), password: 'weak' })).status).toBe(400);
  });
});
