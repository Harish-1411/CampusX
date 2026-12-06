import mongoose, { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import * as M from '../src/models';

const id = () => new Types.ObjectId();
const dupKey = async (p: Promise<unknown>) => {
  await expect(p).rejects.toMatchObject({ code: 11000 });
};

describe('model registry', () => {
  it('registers all 42 required models (16 from Slice 1, QrCredential from Slice 4, 7 chat/notification models from Slice 5, 12 AI career models from Slice 6, 4 certificate/gamification models from Slice 7, TenantConfig and TenantUsageCounter from Slice 8)', () => {
    const names = ['User', 'College', 'Department', 'Event', 'Registration', 'Team', 'EventSession', 'AttendanceRecord', 'Submission', 'JudgeAssignment', 'Evaluation', 'Result', 'Certificate', 'Achievement', 'Notification', 'AuditLog', 'QrCredential',
      'NotificationPreference', 'Conversation', 'ConversationParticipant', 'Message', 'MessageAttachment', 'ChatReaction', 'ChatReport',
      'AIConversation', 'AIMessage', 'Resume', 'ResumeAnalysis', 'JobDescription', 'JobMatch', 'SkillProfile', 'CareerRoadmap', 'InterviewSession', 'InterviewQuestion', 'AIUsageLog', 'AIUsageCounter',
      'CertificateTemplate', 'PointRule', 'BadgeDefinition', 'Counter', 'TenantConfig', 'TenantUsageCounter'];
    expect(names).toHaveLength(42);
    for (const n of names) expect(mongoose.models[n], n).toBeDefined();
    expect(Object.keys(mongoose.models)).toHaveLength(42);
  });

  it('builds the critical unique indexes in MongoDB', async () => {
    const expectUnique = async (model: mongoose.Model<any>, keys: string[]) => {
      const idx = await model.collection.indexes();
      const found = idx.some((i) => i.unique && JSON.stringify(Object.keys(i.key)) === JSON.stringify(keys));
      expect(found, `${model.modelName} unique(${keys.join(',')})`).toBe(true);
    };
    await expectUnique(M.User, ['email']);
    await expectUnique(M.User, ['isBootstrapAdmin']);
    await expectUnique(M.College, ['code']);
    await expectUnique(M.Department, ['collegeId', 'code']);
    await expectUnique(M.Registration, ['eventId', 'userId']);
    await expectUnique(M.Team, ['eventId', 'nameKey']);
    await expectUnique(M.AttendanceRecord, ['sessionId', 'userId']);
    await expectUnique(M.Submission, ['eventId', 'ownerKey']);
    await expectUnique(M.JudgeAssignment, ['eventId', 'judgeId', 'submissionId']);
    await expectUnique(M.Evaluation, ['submissionId', 'judgeId']);
    await expectUnique(M.Result, ['eventId', 'entryKey']);
    await expectUnique(M.Certificate, ['certificateNumber']);
    await expectUnique(M.Certificate, ['verificationCode']);
    await expectUnique(M.Achievement, ['userId', 'sourceKey']);
    await expectUnique(M.Event, ['slug']);
    // Slice 6
    await expectUnique(M.AIMessage, ['conversationId', 'seq']);
    await expectUnique(M.SkillProfile, ['userId']);
    await expectUnique(M.InterviewQuestion, ['sessionId', 'order']);
    await expectUnique(M.AIUsageCounter, ['userId', 'day']);
    // One running job per resume / (job, resume) and one active roadmap per student are enforced by partial unique indexes.
    const partial = async (model: mongoose.Model<any>, keys: string[]) => {
      const idx = await model.collection.indexes();
      expect(idx.some((i) => i.unique && i.partialFilterExpression && JSON.stringify(Object.keys(i.key)) === JSON.stringify(keys)), `${model.modelName} partial unique(${keys.join(',')})`).toBe(true);
    };
    await partial(M.ResumeAnalysis, ['resumeId']);
    await partial(M.JobMatch, ['jobId', 'resumeId']);
    await partial(M.CareerRoadmap, ['userId']);
  });
});

describe('uniqueness guarantees', () => {
  it('prevents duplicate registrations', async () => {
    const doc = { collegeId: id(), eventId: id(), userId: id(), status: 'confirmed' };
    await M.Registration.create(doc);
    await dupKey(M.Registration.create(doc));
  });

  it('prevents duplicate attendance records', async () => {
    const doc = { collegeId: id(), eventId: id(), sessionId: id(), userId: id(), registrationId: id(), method: 'qr' };
    await M.AttendanceRecord.create(doc);
    await dupKey(M.AttendanceRecord.create(doc));
  });

  it('prevents duplicate certificate numbers and verification codes', async () => {
    const base = () => ({ collegeId: id(), eventId: id(), userId: id(), type: 'participation', achievementTitle: 'Participant', recipientName: 'A', eventName: 'E', collegeName: 'C', issuedBy: id() });
    await M.Certificate.create({ ...base(), certificateNumber: 'CX-2026-000001', verificationCode: 'code-1' });
    await dupKey(M.Certificate.create({ ...base(), certificateNumber: 'CX-2026-000001', verificationCode: 'code-2' }));
    await dupKey(M.Certificate.create({ ...base(), certificateNumber: 'CX-2026-000002', verificationCode: 'code-1' }));
  });

  it('allows only one VALID certificate per recipient/event/type, but permits a reissue after revocation', async () => {
    const shared = { collegeId: id(), eventId: id(), userId: id(), type: 'winner', achievementTitle: 'Winner', recipientName: 'A', eventName: 'E', collegeName: 'C', issuedBy: id() };
    const first = await M.Certificate.create({ ...shared, certificateNumber: 'CX-V-1', verificationCode: 'v1' });
    await dupKey(M.Certificate.create({ ...shared, certificateNumber: 'CX-V-2', verificationCode: 'v2' }));
    first.status = 'revoked';
    await first.save();
    await expect(M.Certificate.create({ ...shared, certificateNumber: 'CX-V-3', verificationCode: 'v3', version: 2 })).resolves.toBeTruthy();
  });

  it('prevents duplicate achievement awards and duplicate badges', async () => {
    const userId = id();
    const pts = { userId, kind: 'points', title: 'Hackathon win', points: 100, sourceKey: 'result:abc' };
    await M.Achievement.create(pts);
    await dupKey(M.Achievement.create(pts));
    await M.Achievement.create({ userId, kind: 'badge', badge: 'coder', title: 'Coder', sourceKey: 'badge:coder:1' });
    await dupKey(M.Achievement.create({ userId, kind: 'badge', badge: 'coder', title: 'Coder', sourceKey: 'badge:coder:2' }));
    await expect(M.Achievement.create({ userId, kind: 'badge', title: 'No badge', sourceKey: 'x' })).rejects.toThrow(/badge is required/);
  });

  it('prevents duplicate team names (case-insensitive) per event, duplicate submissions and duplicate evaluations', async () => {
    const eventId = id();
    await M.Team.create({ collegeId: id(), eventId, name: 'Byte Force', leaderId: id() });
    await dupKey(M.Team.create({ collegeId: id(), eventId, name: 'BYTE force', leaderId: id() }));
    await M.Team.create({ collegeId: id(), eventId: id(), name: 'Byte Force', leaderId: id() }); // other event is fine

    const sub = { collegeId: id(), eventId, submittedBy: id(), ownerKey: 'team:1', title: 'Project' };
    await M.Submission.create(sub);
    await dupKey(M.Submission.create(sub));

    const ev = { collegeId: id(), eventId, submissionId: id(), judgeId: id(), assignmentId: id() };
    await M.Evaluation.create(ev);
    await dupKey(M.Evaluation.create(ev));
  });
});

describe('validation rules', () => {
  const baseUser = { name: 'T User', email: `t${Date.now()}@x.example`, passwordHash: 'x' };

  it('requires a college for staff roles and forbids one for super admins; students may be external', async () => {
    for (const role of ['college_admin', 'organizer', 'judge']) {
      await expect(M.User.create({ ...baseUser, email: `${role}@x.example`, role })).rejects.toThrow(/collegeId is required/);
    }
    await expect(M.User.create({ ...baseUser, email: 'sa@x.example', role: 'super_admin', collegeId: id() })).rejects.toThrow(/cannot belong to a college/);
    await expect(M.User.create({ ...baseUser, email: 'ext@x.example', role: 'student' })).resolves.toBeTruthy();
  });

  it('rejects unknown roles and malformed e-mail addresses', async () => {
    await expect(M.User.create({ ...baseUser, email: 'a@b.example', role: 'wizard' })).rejects.toThrow();
    await expect(M.User.create({ ...baseUser, email: 'not-an-email', role: 'student' })).rejects.toThrow();
  });

  it('validates event dates, team size and enumerations', async () => {
    const now = Date.now();
    const ok = { collegeId: id(), createdBy: id(), title: 'Hack 2026', slug: `hack-${now}`, category: 'hackathon', mode: 'hybrid', startAt: new Date(now + 1e7), endAt: new Date(now + 2e7), registrationOpensAt: new Date(now), registrationClosesAt: new Date(now + 5e6) };
    await expect(M.Event.create({ ...ok, endAt: new Date(now) })).rejects.toThrow(/endAt must be after startAt/);
    await expect(M.Event.create({ ...ok, slug: 's2', registrationClosesAt: new Date(now - 1) })).rejects.toThrow(/registrationClosesAt/);
    await expect(M.Event.create({ ...ok, slug: 's3', teamSize: { min: 4, max: 2 } })).rejects.toThrow(/teamSize/);
    await expect(M.Event.create({ ...ok, slug: 's4', category: 'quidditch' })).rejects.toThrow();
    await expect(M.Event.create({ ...ok, slug: 's5', status: 'teleported' })).rejects.toThrow();
    await expect(M.Event.create({ ...ok, slug: 's6' })).resolves.toBeTruthy();
  });

  it('never serialises secrets from users or QR session tokens', async () => {
    const u = await M.User.create({ ...baseUser, email: 'json@x.example', role: 'student' });
    const json = JSON.stringify(u.toJSON());
    expect(json).not.toContain('passwordHash');
    const s = await M.EventSession.create({ collegeId: id(), eventId: id(), title: 'Day 1', startAt: new Date(), endAt: new Date(Date.now() + 1e6), createdBy: id(), checkInTokenHash: 'secret-hash' });
    expect(JSON.stringify(s.toJSON())).not.toContain('secret-hash');
    expect(s.toJSON()).toHaveProperty('id');
  });
});
