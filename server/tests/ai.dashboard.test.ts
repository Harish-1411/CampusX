import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyzeResume, defaults, GET, installFakeAi, makeStudent, makeTenant, PATCH, POST, PUT, removeFakeAi, settleJobs, studentWithResume, waitForDone } from './ai.helpers';

let fake: ReturnType<typeof installFakeAi>;
beforeEach(() => { fake = installFakeAi(); });
afterEach(async () => { removeFakeAi(); await settleJobs(); });
const dash = async (token: string) => (await GET(token, '/ai/dashboard')).body.data;

describe('AI student dashboard', () => {
  it('guides a brand-new student: no scores, no invented numbers, clear next steps', async () => {
    const s = await makeStudent();
    const d = await dash(s.token);
    expect(d.ai).toMatchObject({ configured: true, message: null });
    expect(d.resume).toMatchObject({ hasResume: false, completenessScore: null, atsScore: null, trend: [] });
    expect(d.skills).toMatchObject({ identified: [], toImprove: [], targetRole: null, coveragePercent: null });
    expect(d.interview).toMatchObject({ sessions: 0, completed: 0, averageScore: null });
    expect(d.readiness).toEqual({ score: null, basedOn: [] });
    expect(d.goals.active).toEqual([]);
    expect(d.recentConversations).toEqual([]); expect(d.recentAnalyses).toEqual([]);
    expect(d.nextActions.map((a: any) => a.id)).toEqual(expect.arrayContaining(['upload-resume', 'pick-role']));
    expect(d.nextActions[0].to).toMatch(/^\/app\/ai\//);
  });

  it('tells the student when AI is not configured instead of pretending', async () => {
    removeFakeAi();
    const s = await makeStudent();
    const d = await dash(s.token);
    expect(d.ai.configured).toBe(false);
    expect(d.ai.message).toMatch(/not configured/i);
  });

  it('reflects real saved progress and computes readiness from the available signals with a transparent formula', async () => {
    const t = await makeTenant();
    const s = await studentWithResume(t.college._id);
    const analysis = await analyzeResume(s.token, s.resumeId, 'fullstack');
    await PUT(s.token, '/ai/skills/target-role', { targetRole: 'fullstack' });
    await POST(s.token, '/ai/skills/goals', { title: 'Learn GraphQL basics' });
    const rm = (await POST(s.token, '/ai/roadmap/generate', { targetRole: 'fullstack', durationWeeks: 2, hoursPerWeek: 6 })).body.data;
    await PATCH(s.token, `/ai/roadmap/goals/${rm.weeks[0].goals[0].id}`, { done: true });
    const iv = (await POST(s.token, '/ai/interviews', { role: 'fullstack', type: 'technical', difficulty: 'beginner', questionCount: 3 })).body.data;
    fake.on('evaluation', () => defaults.evaluation(8));
    await POST(s.token, `/ai/interviews/${iv.id}/questions/${iv.questions[0].id}/answer`, { answer: 'My answer' });
    await POST(s.token, `/ai/interviews/${iv.id}/complete`);
    await POST(s.token, '/ai/chat', { message: 'Career advice please' });

    const d = await dash(s.token);
    expect(d.resume).toMatchObject({ hasResume: true, latestAnalysisId: analysis.id, atsScore: analysis.atsScore, completenessScore: analysis.completenessScore, targetRole: 'fullstack' });
    expect(d.resume.trend).toHaveLength(1);
    expect(d.skills.identified).toEqual(expect.arrayContaining(['ReactJS', 'Node.js', 'Docker'])); // the student’s own wording
    expect(d.skills.identified).not.toContain('Kubernetes');
    expect(d.skills.targetRole).toBe('fullstack');
    expect(d.skills.toImprove.length).toBeGreaterThan(0);
    expect(d.skills.byCategory.map((c: any) => c.category)).toEqual(['technical', 'soft']);
    expect(d.interview).toMatchObject({ sessions: 1, completed: 1, averageScore: 80, lastScore: 80, readinessPercent: 80 });
    expect(d.goals.roadmapPercent).toBe(25);
    expect(d.goals.active.map((g: any) => g.source).sort()).toEqual(['roadmap', 'skill']); // week 1 has 2 goals, 1 done
    expect(d.recentConversations[0].title).toBe('Career advice please');
    expect(d.recentAnalyses[0]).toMatchObject({ resumeName: 'priya-resume.pdf', atsScore: analysis.atsScore, status: 'completed' });

    // readiness = weighted mean of the signals that exist: ATS 30, completeness 20, skills 25, interview 25
    const by = Object.fromEntries(d.readiness.basedOn.map((c: any) => [c.key, c]));
    expect(Object.keys(by).sort()).toEqual(['ats', 'interview', 'resume', 'skills']);
    expect(by.ats).toMatchObject({ value: analysis.atsScore, weight: 30 });
    expect(by.skills.value).toBe(d.skills.coveragePercent);
    const expected = Math.round((30 * by.ats.value + 20 * by.resume.value + 25 * by.skills.value + 25 * by.interview.value) / 100);
    expect(d.readiness.score).toBe(expected);
  });

  it('renormalises readiness over only the signals that exist (and says which)', async () => {
    const t = await makeTenant();
    const s = await studentWithResume(t.college._id);
    const a = await analyzeResume(s.token, s.resumeId);
    const d = await dash(s.token);
    expect(d.readiness.basedOn.map((c: any) => c.key).sort()).toEqual(['ats', 'resume']);
    expect(d.readiness.score).toBe(Math.round((30 * a.atsScore + 20 * a.completenessScore) / 50));
  });

  it('recommends specific, relevant next actions as progress changes', async () => {
    const t = await makeTenant();
    const s = await studentWithResume(t.college._id);
    let d = await dash(s.token);
    expect(d.nextActions.map((a: any) => a.id)).toContain('analyze-resume'); // uploaded but not analysed yet
    await analyzeResume(s.token, s.resumeId, 'fullstack');
    await PUT(s.token, '/ai/skills/target-role', { targetRole: 'fullstack' });
    d = await dash(s.token);
    const ids = d.nextActions.map((a: any) => a.id);
    expect(ids).toEqual(expect.arrayContaining(['create-roadmap', 'first-interview', 'match-job']));
    expect(ids).not.toContain('analyze-resume');
    expect(d.nextActions.find((a: any) => a.id === 'match-job').to).toBe('/app/ai/jobs');
    // completing the corresponding work removes the recommendation
    const job = (await POST(s.token, '/ai/jobs', { title: 'Dev', text: 'Full Stack Developer. Required: React, Node.js, MongoDB and GraphQL. Build and ship web features with a team.' })).body.data;
    await waitForDone(s.token, `/ai/matches/${(await POST(s.token, `/ai/jobs/${job.id}/matches`, { resumeId: s.resumeId })).body.data.id}`);
    await POST(s.token, '/ai/roadmap/generate', { targetRole: 'fullstack', durationWeeks: 2, hoursPerWeek: 5 });
    d = await dash(s.token);
    expect(d.nextActions.map((a: any) => a.id)).not.toContain('match-job');
    expect(d.nextActions.map((a: any) => a.id)).not.toContain('create-roadmap');
    expect(d.nextActions.map((a: any) => a.id)).toContain('roadmap-week');
  });

  it('shows how the resume scores trend across analyses (oldest first)', async () => {
    const t = await makeTenant();
    const s = await studentWithResume(t.college._id);
    for (const role of ['frontend', 'backend', 'fullstack']) await analyzeResume(s.token, s.resumeId, role);
    const d = await dash(s.token);
    expect(d.resume.trend).toHaveLength(3);
    expect(d.resume.trend.map((p: any) => p.at)).toEqual([...d.resume.trend.map((p: any) => p.at)].sort());
    expect(d.recentAnalyses).toHaveLength(3);
  });
});
