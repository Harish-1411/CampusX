import { careerRoleLabel, type DashboardDto, type NextAction } from '@campusx/shared';
import { AIConversation, InterviewSession, JobMatch, Resume, ResumeAnalysis } from '../../models';
import type { AuthContext } from '../../types/auth';
import { owned } from './access';
import { getAiStatus } from './provider';
import { getActiveRoadmap } from './roadmap.service';
import { computeGap, getProfileDoc } from './skills.service';
import { interviewAnalytics } from './interview.service';

type A = Pick<AuthContext, 'userId' | 'collegeId'>;
const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

export async function buildDashboard(auth: AuthContext): Promise<DashboardDto> {
  const [profile, analyses, resumeCount, sessionCount, recentSessions, conversations, roadmap, matchCount, analytics] = await Promise.all([
    getProfileDoc(auth),
    ResumeAnalysis.find(owned(auth, { status: 'completed' })).select('resumeId targetRole completenessScore atsScore completedAt createdAt extracted ats status').sort({ createdAt: -1 }).limit(8),
    Resume.countDocuments(owned(auth)),
    InterviewSession.countDocuments(owned(auth)),
    InterviewSession.find(owned(auth, { status: 'completed', overallScore: { $ne: null } })).sort({ completedAt: -1 }).limit(5).select('overallScore'),
    AIConversation.find(owned(auth)).sort({ lastMessageAt: -1 }).limit(5),
    getActiveRoadmap(auth),
    JobMatch.countDocuments(owned(auth, { status: 'completed' })),
    interviewAnalytics(auth),
  ]);
  const latest = analyses[0] ?? null;
  const gap = profile.targetRole ? await computeGap(auth, profile.targetRole) : null;
  const x: any = latest?.extracted;

  const identified = [...new Set([...(x?.skills?.technical ?? []), ...(x?.skills?.soft ?? []), ...profile.skills.filter((s) => s.status === 'have').map((s) => s.name)])].slice(0, 40);
  const scores = recentSessions.map((s) => s.overallScore ?? 0);
  const interviewAvg = avg(scores);
  const completed = await InterviewSession.countDocuments(owned(auth, { status: 'completed' }));

  const comps = [
    ...(latest?.atsScore != null ? [{ key: 'ats', label: 'ATS estimate', value: latest.atsScore, weight: 30 }] : []),
    ...(latest?.completenessScore != null ? [{ key: 'resume', label: 'Resume completeness', value: latest.completenessScore, weight: 20 }] : []),
    ...(gap ? [{ key: 'skills', label: 'Skills coverage', value: gap.coveragePercent, weight: 25 }] : []),
    ...(interviewAvg !== null ? [{ key: 'interview', label: 'Interview practice', value: interviewAvg, weight: 25 }] : []),
  ];
  const totalW = comps.reduce((a, c) => a + c.weight, 0);
  const readiness = comps.length ? Math.round(comps.reduce((a, c) => a + c.weight * c.value, 0) / totalW) : null;

  const week = roadmap?.weeks.find((w) => w.week === roadmap.currentWeek);
  const activeGoals = [
    ...(roadmap && roadmap.status === 'active' ? (week?.goals ?? []).filter((g) => !g.done).slice(0, 5).map((g) => ({ id: g.id, title: g.title, source: 'roadmap' as const, week: week!.week })) : []),
    ...profile.goals.filter((g) => g.status !== 'done').slice(0, 5).map((g) => ({ id: String(g._id), title: g.title, source: 'skill' as const })),
  ];

  const names = new Map((await Resume.find({ _id: { $in: analyses.map((a) => a.resumeId) } }).select('originalName')).map((r) => [String(r._id), r.originalName]));
  const nextActions = buildNextActions({ resumeCount, hasAnalysis: !!latest, ats: latest?.atsScore ?? null, latestId: latest ? String(latest._id) : null, role: profile.targetRole ?? null, coverage: gap?.coveragePercent ?? null, topGap: gap?.priorities[0]?.name ?? null, roadmap, completedInterviews: completed, interviewAvg, weakTopic: [...analytics.byTopic].sort((a, b) => a.average - b.average)[0]?.topic ?? null, matchCount, sessionCount });

  return {
    ai: { configured: getAiStatus().configured, message: getAiStatus().message },
    resume: {
      hasResume: resumeCount > 0, latestAnalysisId: latest ? String(latest._id) : null, completenessScore: latest?.completenessScore ?? null, atsScore: latest?.atsScore ?? null, targetRole: latest?.targetRole ?? null,
      analyzedAt: latest?.completedAt ? new Date(latest.completedAt).toISOString() : null,
      trend: [...analyses].reverse().map((a) => ({ at: new Date(a.completedAt ?? a.createdAt).toISOString(), completeness: a.completenessScore ?? null, ats: a.atsScore ?? null })),
    },
    skills: { identified, toImprove: (gap?.priorities ?? []).map((p) => ({ name: p.name, importance: p.importance })), targetRole: profile.targetRole ?? null, coveragePercent: gap?.coveragePercent ?? null, byCategory: gap?.byCategory ?? [] },
    interview: { sessions: sessionCount, completed, averageScore: interviewAvg, lastScore: scores[0] ?? null, readinessPercent: interviewAvg },
    goals: { active: activeGoals, roadmapPercent: roadmap?.progress.percent ?? null },
    readiness: { score: readiness, basedOn: comps },
    recentConversations: conversations.map((c) => ({ id: String(c._id), title: c.title, lastMessageAt: new Date(c.lastMessageAt).toISOString() })),
    recentAnalyses: analyses.slice(0, 5).map((a) => ({ id: String(a._id), resumeName: names.get(String(a.resumeId)) ?? 'Resume', completenessScore: a.completenessScore ?? null, atsScore: a.atsScore ?? null, createdAt: new Date(a.createdAt).toISOString(), status: a.status as any })),
    nextActions,
  };
}

interface NA { resumeCount: number; hasAnalysis: boolean; ats: number | null; latestId: string | null; role: string | null; coverage: number | null; topGap: string | null; roadmap: Awaited<ReturnType<typeof getActiveRoadmap>>; completedInterviews: number; interviewAvg: number | null; weakTopic: string | null; matchCount: number; sessionCount: number }

/** Plain rules over the student's own saved progress. No AI call, so it always works and costs nothing. */
export function buildNextActions(s: NA): NextAction[] {
  const out: NextAction[] = [];
  const add = (id: string, title: string, description: string, to: string, priority: NextAction['priority']) => out.push({ id, title, description, to, priority });
  if (s.resumeCount === 0) add('upload-resume', 'Upload your resume', 'Get a completeness score, an ATS estimate and concrete fixes in about a minute.', '/app/ai/resumes', 'high');
  else if (!s.hasAnalysis) add('analyze-resume', 'Analyze your resume', 'Run the analyzer on your uploaded resume to see your scores.', '/app/ai/resumes', 'high');
  else if (s.ats !== null && s.ats < 70) add('improve-ats', 'Raise your ATS estimate', `Your estimate is ${s.ats}/100. Review the keywords and weak categories in your latest analysis.`, `/app/ai/resumes/analyses/${s.latestId}`, 'medium');
  if (!s.role) add('pick-role', 'Choose your target role', 'Pick a role to unlock your skills gap, roadmap and role-specific interview practice.', '/app/ai/skills', 'high');
  else {
    if (s.coverage !== null && s.coverage < 60 && s.topGap) add('close-gap', `Start learning ${s.topGap}`, `You cover ${s.coverage}% of the ${careerRoleLabel(s.role)} skills. ${s.topGap} is the highest-impact gap.`, '/app/ai/skills', 'medium');
    if (!s.roadmap) add('create-roadmap', 'Create your learning roadmap', 'Turn your skill gaps into a week-by-week plan you can tick off.', '/app/ai/roadmap', 'medium');
  }
  if (s.roadmap?.status === 'active') add('roadmap-week', `Finish week ${s.roadmap.currentWeek} of your roadmap`, `${s.roadmap.progress.doneGoals} of ${s.roadmap.progress.totalGoals} goals done.`, '/app/ai/roadmap', 'medium');
  if (s.completedInterviews === 0) add('first-interview', 'Take a mock interview', 'Practise with AI-generated questions and get feedback on each answer.', '/app/ai/interviews', s.role ? 'medium' : 'low');
  else if (s.interviewAvg !== null && s.interviewAvg < 65 && s.weakTopic) add('practice-topic', `Practise ${s.weakTopic}`, `Your average interview score is ${s.interviewAvg}/100 and ${s.weakTopic} is your weakest topic so far.`, '/app/ai/interviews', 'medium');
  if (s.hasAnalysis && s.matchCount === 0) add('match-job', 'Match your resume to a job', 'Paste a job description to see which required skills you are missing.', '/app/ai/jobs', 'low');
  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.priority] - rank[b.priority]).slice(0, 6);
}

