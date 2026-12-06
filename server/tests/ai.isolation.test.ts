import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AIConversation, AIMessage, CareerRoadmap, InterviewQuestion, JobDescription, Resume } from '../src/models';
import { deleteAllMyAiData } from '../src/modules/ai/privacy.service';
import { API, analyzeResume, app, bearer, DELETE, GET, installFakeAi, makeStudent, makeTenant, PATCH, POST, PUT, removeFakeAi, settleJobs, storedFiles, studentWithResume, uploadFile, waitForDone, makePdf, SAMPLE_RESUME_LINES } from './ai.helpers';

let fake: ReturnType<typeof installFakeAi>;
beforeEach(() => { fake = installFakeAi(); });
afterEach(async () => { removeFakeAi(); await settleJobs(); });

const JD = 'Full Stack Developer. Required: React, Node.js, MongoDB and GraphQL experience. You will build and ship web features with a small team.';

/** Everything one student can own on the AI platform. */
async function populate() {
  const t = await makeTenant();
  const s = await studentWithResume(t.college._id);
  const analysis = await analyzeResume(s.token, s.resumeId);
  const job = (await POST(s.token, '/ai/jobs', { title: 'Dev', text: JD })).body.data;
  const match = await waitForDone(s.token, `/ai/matches/${(await POST(s.token, `/ai/jobs/${job.id}/matches`, { resumeId: s.resumeId })).body.data.id}`);
  const chat = (await POST(s.token, '/ai/chat', { message: 'Private career question' })).body.data;
  const iv = (await POST(s.token, '/ai/interviews', { role: 'frontend', type: 'technical', difficulty: 'beginner', questionCount: 3 })).body.data;
  const rm = (await POST(s.token, '/ai/roadmap/generate', { targetRole: 'frontend', durationWeeks: 2, hoursPerWeek: 5 })).body.data;
  const goal = (await POST(s.token, '/ai/skills/goals', { title: 'My private goal' })).body.data.goals[0];
  return { t, s, analysis, job, match, chat, iv, rm, goal };
}

describe('authentication and role access', () => {
  const unauth = ['/ai/status', '/ai/dashboard', '/ai/resumes', '/ai/analyses', '/ai/jobs', '/ai/matches', '/ai/conversations', '/ai/suggestions', '/ai/skills/profile', '/ai/skills/gap', '/ai/roadmap', '/ai/interviews', '/ai/usage', '/ai/usage/college'];
  it.each(unauth)('401 without a token: GET %s', async (url) => { expect((await request(app).get(`${API}${url}`)).status).toBe(401); });
  it('401 for a garbage or tampered token', async () => {
    expect((await request(app).get(`${API}/ai/resumes`).set({ Authorization: 'Bearer not.a.jwt' })).status).toBe(401);
  });

  it('only students can use the AI platform; every other role gets 403 on every feature endpoint', async () => {
    const t = await makeTenant();
    const feature = ['/ai/dashboard', '/ai/resumes', '/ai/analyses', '/ai/jobs', '/ai/matches', '/ai/conversations', '/ai/suggestions', '/ai/skills/profile', '/ai/skills/roles', '/ai/roadmap', '/ai/interviews', '/ai/interviews/analytics', '/ai/usage', '/ai/usage/calls'];
    for (const [role, token] of Object.entries({ admin: t.t.admin, organizer: t.t.organizer, judge: t.t.judge })) {
      for (const url of feature) expect([role, url, (await GET(token, url)).status]).toEqual([role, url, 403]);
      expect((await POST(token, '/ai/chat', { message: 'hi' })).status).toBe(403);
      expect((await uploadFile(token, '/ai/resumes', 'r.pdf', await makePdf(SAMPLE_RESUME_LINES))).status).toBe(403);
      expect((await POST(token, '/ai/roadmap/generate', { targetRole: 'frontend' })).status).toBe(403);
      expect((await DELETE(token, '/ai/me/data')).status).toBe(403);
      expect((await GET(token, '/ai/status')).status).toBe(200); // everyone may learn whether AI is configured
    }
    expect(fake.calls).toHaveLength(0); // no forbidden request ever reached the provider
  });

  it('external students (no college) can use the platform, privately', async () => {
    const ext = await makeStudent(); // collegeId = null
    const up = await uploadFile(ext.token, '/ai/resumes', 'r.pdf', await makePdf(SAMPLE_RESUME_LINES));
    expect(up.status).toBe(201);
    expect((await POST(ext.token, '/ai/chat', { message: 'hello' })).status).toBe(200);
    const other = await makeStudent();
    expect((await GET(other.token, `/ai/resumes/${up.body.data.id}`)).status).toBe(404);
    expect((await GET(other.token, '/ai/resumes')).body.data).toEqual([]);
  });
});

describe('tenant and ownership isolation', () => {
  it('no other student (same college) can read, change or delete any of a student’s AI data: uniform 404', async () => {
    const d = await populate();
    const peer = await makeStudent(d.t.college._id);
    const q = d.iv.questions[0].id;
    const reqs: [string, string, object?][] = [
      ['GET', `/ai/resumes/${d.s.resumeId}`], ['GET', `/ai/resumes/${d.s.resumeId}/preview`], ['GET', `/ai/resumes/${d.s.resumeId}/file`], ['DELETE', `/ai/resumes/${d.s.resumeId}`],
      ['POST', `/ai/resumes/${d.s.resumeId}/analyses`, {}], ['GET', `/ai/analyses/${d.analysis.id}`], ['GET', `/ai/analyses/${d.analysis.id}/ats`], ['DELETE', `/ai/analyses/${d.analysis.id}`],
      ['GET', `/ai/jobs/${d.job.id}`], ['DELETE', `/ai/jobs/${d.job.id}`], ['POST', `/ai/jobs/${d.job.id}/matches`, { resumeId: d.s.resumeId }],
      ['GET', `/ai/matches/${d.match.id}`], ['DELETE', `/ai/matches/${d.match.id}`],
      ['GET', `/ai/conversations/${d.chat.conversation.id}`], ['GET', `/ai/conversations/${d.chat.conversation.id}/messages`], ['PATCH', `/ai/conversations/${d.chat.conversation.id}`, { title: 'hacked' }], ['DELETE', `/ai/conversations/${d.chat.conversation.id}`], ['POST', `/ai/conversations/${d.chat.conversation.id}/regenerate`, {}],
      ['GET', `/ai/interviews/${d.iv.id}`], ['POST', `/ai/interviews/${d.iv.id}/questions/${q}/answer`, { answer: 'stolen answer' }], ['POST', `/ai/interviews/${d.iv.id}/questions/${q}/skip`], ['POST', `/ai/interviews/${d.iv.id}/complete`], ['DELETE', `/ai/interviews/${d.iv.id}`],
      ['PATCH', `/ai/roadmap/goals/${d.rm.weeks[0].goals[0].id}`, { done: true }], ['DELETE', `/ai/roadmap/${d.rm.id}`],
      ['PATCH', `/ai/skills/goals/${d.goal.id}`, { status: 'done' }], ['DELETE', `/ai/skills/goals/${d.goal.id}`],
    ];
    const before = fake.calls.length;
    for (const [method, url, body] of reqs) {
      const res = await request(app)[method.toLowerCase() as 'get'](`${API}${url}`).set(bearer(peer.token)).send(body as object);
      expect([method, url, res.status]).toEqual([method, url, 404]);
      expect(res.body.error.code).toBe('NOT_FOUND');
      expect(JSON.stringify(res.body)).not.toMatch(/Priya|Private career question|My private goal/);
    }
    expect(fake.calls.length).toBe(before); // no AI call was made on the attacker's behalf, so no cost either
    // ...and nothing was changed
    expect(await Resume.countDocuments({ _id: d.s.resumeId })).toBe(1);
    expect((await AIConversation.findById(d.chat.conversation.id))!.title).not.toBe('hacked');
    expect(await InterviewQuestion.countDocuments({ _id: q, status: 'pending' })).toBe(1);
    expect((await CareerRoadmap.findById(d.rm.id))!.weeks[0]!.goals[0]!.done).toBe(false);
  });

  it('other colleges and external students are blocked in exactly the same way', async () => {
    const d = await populate();
    const otherCollege = await makeStudent((await makeTenant()).college._id);
    const external = await makeStudent();
    for (const intruder of [otherCollege, external]) {
      for (const url of [`/ai/resumes/${d.s.resumeId}`, `/ai/analyses/${d.analysis.id}`, `/ai/jobs/${d.job.id}`, `/ai/matches/${d.match.id}`, `/ai/conversations/${d.chat.conversation.id}/messages`, `/ai/interviews/${d.iv.id}`]) expect((await GET(intruder.token, url)).status).toBe(404);
      for (const list of ['/ai/resumes', '/ai/analyses', '/ai/jobs', '/ai/matches', '/ai/conversations', '/ai/interviews']) expect((await GET(intruder.token, list)).body.data).toEqual([]);
      expect((await GET(intruder.token, '/ai/roadmap')).body.data).toBeNull();
      expect((await GET(intruder.token, '/ai/skills/profile')).body.data.goals).toEqual([]);
    }
  });

  it('a student can only combine their OWN resume with their OWN job description', async () => {
    const a = await populate(); const b = await populate();
    expect((await POST(b.s.token, `/ai/jobs/${b.job.id}/matches`, { resumeId: a.s.resumeId })).status).toBe(404); // someone else's resume
    expect((await POST(b.s.token, `/ai/jobs/${a.job.id}/matches`, { resumeId: b.s.resumeId })).status).toBe(404); // someone else's job
    expect((await GET(b.s.token, '/ai/analyses', { resumeId: a.s.resumeId })).body.data).toEqual([]);
    expect((await GET(b.s.token, '/ai/matches', { jobId: a.job.id })).body.data).toEqual([]);
  });

  it('keeps data out of other students’ AI context (chat prompt, dashboards, analytics, usage)', async () => {
    const a = await populate();
    const b = await makeStudent(a.t.college._id);
    await POST(b.token, '/ai/chat', { message: 'Tell me about my resume and skills' });
    const sys = fake.last('chat')!.system;
    expect(sys).not.toMatch(/Priya|Latest resume analysis|ATS estimate/);
    const dash = (await GET(b.token, '/ai/dashboard')).body.data;
    expect(dash.resume).toMatchObject({ hasResume: false, atsScore: null });
    expect(dash.recentConversations.every((c: any) => c.title !== 'Private career question')).toBe(true);
    expect((await GET(b.token, '/ai/interviews/analytics')).body.data.answered).toBe(0);
    expect((await GET(b.token, '/ai/usage')).body.data.today.requests).toBe(1);
  });

  it('rejects malformed ids with a client error, never a server error', async () => {
    const s = await makeStudent();
    for (const id of ['abc', '123', '%00', '{"$ne":null}', '../../x']) {
      const res = await GET(s.token, `/ai/resumes/${encodeURIComponent(id)}`);
      expect([400, 404]).toContain(res.status);
    }
    expect((await GET(s.token, '/ai/conversations', { q: { $ne: 1 } })).status).toBe(400);
    expect((await GET(s.token, '/ai/resumes', { page: { $gt: 0 } })).status).toBe(400);
  });

  it('prevents NoSQL operator injection through body fields', async () => {
    const s = await makeStudent();
    expect((await POST(s.token, '/ai/chat', { message: { $ne: null } })).status).toBe(400);
    expect((await POST(s.token, '/ai/chat', { message: 'hi', conversationId: { $ne: null } })).status).toBe(400);
    expect((await POST(s.token, '/ai/jobs', { title: { $gt: '' }, text: JD })).status).toBe(400);
    expect((await POST(s.token, '/ai/skills', { name: { $ne: 1 }, status: 'have' })).status).toBe(400);
  });
});

describe('privacy: deleting AI data', () => {
  it('"delete my AI data" removes everything the student made, overwrites their files, and touches nobody else', async () => {
    const a = await populate(); const b = await populate();
    const filesBefore = storedFiles().length;
    const res = await DELETE(a.s.token, '/ai/me/data');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ resumes: 1, analyses: 1, jobDescriptions: 1, jobMatches: 1, conversations: 1, messages: 2, roadmaps: 1, interviews: 1, skillProfiles: 1 });
    expect(res.body.data.interviewQuestions).toBe(3);
    expect(storedFiles().length).toBe(filesBefore - 1);
    for (const url of ['/ai/resumes', '/ai/analyses', '/ai/jobs', '/ai/matches', '/ai/conversations', '/ai/interviews']) expect((await GET(a.s.token, url)).body.data).toEqual([]);
    expect((await GET(a.s.token, '/ai/roadmap')).body.data).toBeNull();
    // student B is untouched
    expect((await GET(b.s.token, '/ai/resumes')).body.data).toHaveLength(1);
    expect((await GET(b.s.token, `/ai/analyses/${b.analysis.id}`)).status).toBe(200);
    expect(await AIMessage.countDocuments({ userId: (await Resume.findById(b.s.resumeId))!.userId })).toBe(2);
    expect(await JobDescription.countDocuments({ userId: (await Resume.findById(b.s.resumeId))!.userId })).toBe(1);
    // usage metadata (no content) is kept so limits cannot be bypassed by deleting data
    expect((await GET(a.s.token, '/ai/usage')).body.data.today.requests).toBeGreaterThan(0);
    expect(await deleteAllMyAiData({ userId: String((await Resume.findById(b.s.resumeId))!.userId), collegeId: String(b.t.college._id) })).toMatchObject({ resumes: 1 });
  });
});

describe('hardening', () => {
  it('does not accept unexpected body fields (mass-assignment protection)', async () => {
    const d = await populate();
    expect((await PATCH(d.s.token, `/ai/conversations/${d.chat.conversation.id}`, { title: 'ok', userId: 'x' })).status).toBe(400);
    expect((await POST(d.s.token, '/ai/skills', { name: 'Docker', status: 'have', source: 'resume' })).status).toBe(400);
    expect((await POST(d.s.token, '/ai/skills/goals', { title: 'goal title', status: 'done' })).status).toBe(400);
    expect((await PUT(d.s.token, '/ai/skills/target-role', { targetRole: 'frontend', userId: 'x' })).status).toBe(400);
  });

  it('never exposes provider secrets or internals through status or errors', async () => {
    const s = await makeStudent();
    const st = JSON.stringify((await GET(s.token, '/ai/status')).body);
    expect(st).not.toMatch(/api[_-]?key|secret|sk-|apiKey/i);
    const fail = JSON.stringify((await (async () => { removeFakeAi(); return POST(s.token, '/ai/chat', { message: 'x' }); })()).body);
    expect(fail).not.toMatch(/sk-|stack|node_modules/);
  });
});
