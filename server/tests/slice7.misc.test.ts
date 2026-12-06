import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { categoryOfType } from '@campusx/shared';
import { Achievement, BadgeDefinition, Certificate, CertificateTemplate, Counter, Notification, PointRule } from '../src/models';
import { nextSequence } from '../src/models/counter.model';
import { awardPoints } from '../src/modules/gamification/award.service';
import { settleGamification } from '../src/modules/gamification/tracker';
import { API, app, attend, bearer, completedScenario, issue, makeTenant, session } from './slice7.helpers';

const oid = () => new mongoose.Types.ObjectId();
const hasIndex = async (m: mongoose.Model<any>, keys: string[], o: { unique?: boolean; partial?: boolean } = {}) => {
  const idx = await m.collection.indexes();
  return idx.some((i) => JSON.stringify(Object.keys(i.key)) === JSON.stringify(keys) && (!o.unique || i.unique) && (!o.partial || i.partialFilterExpression));
};

describe('Slice 7 indexes (the database enforces the invariants)', () => {
  it('creates every unique and partial index the logic relies on', async () => {
    expect(await hasIndex(Certificate, ['eventId', 'userId', 'type'], { unique: true, partial: true })).toBe(true);
    expect(await hasIndex(Certificate, ['verificationCode'], { unique: true })).toBe(true);
    expect(await hasIndex(Certificate, ['certificateNumber'], { unique: true })).toBe(true);
    expect(await hasIndex(Achievement, ['userId', 'sourceKey'], { unique: true })).toBe(true);
    expect(await hasIndex(Achievement, ['userId', 'ruleKey', 'capSlot'], { unique: true, partial: true })).toBe(true);
    expect(await hasIndex(Achievement, ['userId', 'badge'], { unique: true, partial: true })).toBe(true);
    expect(await hasIndex(CertificateTemplate, ['eventId', 'type'], { unique: true })).toBe(true);
    expect(await hasIndex(PointRule, ['collegeId', 'key'], { unique: true })).toBe(true);
    expect(await hasIndex(BadgeDefinition, ['collegeId', 'key'], { unique: true })).toBe(true);
  });

  it('rejects duplicate awards and duplicate valid certificates at the database level', async () => {
    const userId = oid();
    const row = { userId, kind: 'points', title: 't', points: 5, sourceKey: 'k:1' };
    await Achievement.create(row);
    await expect(Achievement.create(row)).rejects.toMatchObject({ code: 11000 });
    await Achievement.create({ ...row, sourceKey: 'k:2', ruleKey: 'r', capSlot: 1 });
    await expect(Achievement.create({ ...row, sourceKey: 'k:3', ruleKey: 'r', capSlot: 1 })).rejects.toMatchObject({ code: 11000 });
  });

  it('hands out strictly increasing, never-repeating sequence numbers under concurrency', async () => {
    const key = `test:${oid()}`;
    const nums = await Promise.all(Array.from({ length: 30 }, () => nextSequence(key)));
    expect([...nums].sort((a, b) => a - b)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
    expect((await Counter.findById(key))!.seq).toBe(30);
  });
});

describe('audit trail filter', () => {
  it('lists only certificate or gamification actions with actionPrefix, inside the caller’s tenant', async () => {
    const { t, ev, people } = await completedScenario(1);
    await attend(ev, people[0]!.user, await session(ev));
    await issue(t.t.admin, ev.id, { type: 'participation', all: true });
    await request(app).patch(`${API}/gamification/rules/event_completion`).set(bearer(t.t.admin)).send({ points: 30 });
    await settleGamification();
    const list = (prefix: string, token = t.t.admin) => request(app).get(`${API}/audit-logs?actionPrefix=${prefix}&limit=100`).set(bearer(token));
    const certs = await list('certificate.');
    expect(certs.status).toBe(200);
    expect(certs.body.data.length).toBeGreaterThan(0);
    expect(certs.body.data.every((l: any) => l.action.startsWith('certificate.'))).toBe(true);
    expect(certs.body.data.map((l: any) => l.action)).toContain('certificate.issue');
    const gam = await list('gamification.');
    expect(gam.body.data.map((l: any) => l.action)).toContain('gamification.rule.update');
    expect(gam.body.data.every((l: any) => l.action.startsWith('gamification.'))).toBe(true);
    const other = await makeTenant();
    expect((await list('certificate.', other.t.admin)).body.data).toHaveLength(0);
    expect((await list('bad prefix!')).status).toBe(400);
    expect((await list('c.*')).status).toBe(400);
  });
});

describe('notification categories', () => {
  it('files the new notification types under Events so existing preferences apply', () => {
    expect(categoryOfType('certificate_issued')).toBe('event');
    expect(categoryOfType('certificate_revoked')).toBe('event');
    expect(categoryOfType('achievement_earned')).toBe('event');
  });

  it('respects a student’s muted Events category (no certificate notification is stored)', async () => {
    const { t, ev, people } = await completedScenario(1);
    await attend(ev, people[0]!.user, await session(ev));
    const patch = await request(app).patch(`${API}/notifications/preferences`).set(bearer(people[0]!.token)).send({ categories: { event: { enabled: false, email: false } } });
    expect(patch.status).toBe(200);
    await issue(t.t.admin, ev.id, { type: 'participation', all: true });
    await settleGamification();
    expect(await Notification.countDocuments({ userId: people[0]!.user._id, type: 'certificate_issued' })).toBe(0);
    expect(await Certificate.countDocuments({ userId: people[0]!.user._id })).toBe(1); // the certificate itself is unaffected
  });

  it('delivers the badge notification exactly once even when the award is retried', async () => {
    const t = await makeTenant();
    await Achievement.create({ userId: t.student._id, collegeId: t.college._id, kind: 'points', ruleKey: 'attendance_verified', title: 'seed', points: 95, sourceKey: 'seed:1' });
    await Promise.all(Array.from({ length: 5 }, (_, i) => awardPoints({ userId: t.student.id, ruleKey: 'attendance_verified', activityRef: `e${i}` })));
    expect(await Notification.countDocuments({ userId: t.student._id, type: 'achievement_earned' })).toBe(1);
  });
});
