import { ATS_DISCLAIMER, type ResumeAnalysisDto, type RoadmapDto, type InterviewSessionDto, type DashboardDto, type SkillGapDto, type JobMatchDto } from '@campusx/shared';

export const STATUS_OK = { configured: true, provider: 'anthropic', model: 'claude-haiku-5-5', missing: [], message: null, limits: { dailyRequests: 150, dailyTokens: 400000 } };
export const STATUS_OFF = { configured: false, provider: null, model: null, missing: ['AI_PROVIDER', 'AI_API_KEY'], message: 'AI features are not configured on this server. An administrator must set AI_PROVIDER, AI_API_KEY (see docs/AI.md). Nothing is simulated while credentials are missing.', limits: { dailyRequests: 150, dailyTokens: 400000 } };

export const conv = (id: string, title: string, over: Record<string, unknown> = {}) => ({ id, title, messageCount: 2, lastMessageAt: '2026-11-20T10:00:00Z', createdAt: '2026-11-20T10:00:00Z', ...over });
export const msg = (id: string, seq: number, role: 'user' | 'assistant', content: string, over: Record<string, unknown> = {}) => ({ id, conversationId: 'c1', seq, role, content, status: 'complete', createdAt: '2026-11-20T10:00:00Z', ...over });

export const ANALYSIS = (over: Partial<ResumeAnalysisDto> = {}): ResumeAnalysisDto => ({
  id: 'an1', resumeId: 'r1', resumeName: 'priya-resume.pdf', targetRole: 'fullstack', status: 'completed', stage: 'done', error: null,
  createdAt: '2026-11-20T10:00:00Z', completedAt: '2026-11-20T10:01:00Z', completenessScore: 82, atsScore: 71, skillsCount: 13, injectionSuspected: false, model: 'm',
  extracted: {
    personal: { name: 'Priya Sharma', email: 'priya@example.com', phone: '+91 98765 43210', location: 'Madurai', links: ['github.com/priya'] }, summary: 'Final-year CS student.',
    education: [{ institution: 'Thiagarajar College of Engineering', degree: 'B.E. CSE', field: null, period: '2022 - 2026', grade: 'CGPA 8.7' }],
    skills: { technical: ['React', 'Node.js', 'MongoDB'], soft: ['Teamwork'] },
    experience: [], internships: [{ title: 'Software Engineering Intern', organization: 'Acme', period: 'Jun 2025', highlights: ['Built 6 REST endpoints'] }],
    projects: [{ name: 'CampusConnect', description: 'Event app', technologies: ['React'], highlights: [] }], certifications: [{ name: 'AWS Cloud Practitioner', issuer: 'AWS', year: '2025' }],
  },
  structure: { sectionsDetected: ['Education', 'Skills', 'Projects'], missingSections: ['Certifications'], wordCount: 420, bulletCount: 9, quantifiedBulletCount: 4, actionVerbRatio: 0.75, estimatedPages: 1, hasEmail: true, hasPhone: true, hasLinks: true },
  languageSuggestions: [{ original: 'Responsible for building APIs', suggestion: 'Built 6 REST APIs', reason: 'Stronger verb and a measurable result' }],
  missingInformation: ['No professional summary'], formattingRecommendations: ['Use consistent date formats'],
  ats: {
    overall: 71, disclaimer: ATS_DISCLAIMER,
    categories: [{ key: 'structure', label: 'Structure & sections', score: 90, weight: 12, notes: ['All core sections were recognised.'] }, { key: 'keywords', label: 'Role keywords', score: 45, weight: 18, notes: ['9 of 20 keywords found.'] }],
    strengths: ['Clear measurable results'], weaknesses: ['Few keywords for the role'], matchedKeywords: ['React', 'Node.js'], missingKeywords: ['TypeScript', 'Docker'], suggestions: ['List TypeScript if you use it.'],
    actionPlan: [{ priority: 'high', action: 'Add a second detailed project', why: 'Projects are your main evidence' }],
  },
  ...over,
});

export const RESUME = (over: Record<string, unknown> = {}) => ({ id: 'r1', originalName: 'priya-resume.pdf', kind: 'pdf', size: 120_000, pageCount: 1, textLength: 2400, warnings: [], createdAt: '2026-11-20T10:00:00Z', latestAnalysis: null, ...over });

export const MATCH = (over: Partial<JobMatchDto> = {}): JobMatchDto => ({
  id: 'm1', jobId: 'j1', resumeId: 'r1', jobTitle: 'Full Stack Developer', resumeName: 'priya-resume.pdf', status: 'completed', stage: 'done', error: null, createdAt: '2026-11-20T10:00:00Z', completedAt: '2026-11-20T10:01:00Z', matchPercentage: 63,
  requirements: { required: ['React', 'Node.js', 'GraphQL'], preferred: ['Docker'], responsibilities: [], seniority: 'Entry', roleTitle: 'Full Stack Developer' },
  matchedRequired: ['React', 'Node.js'], missingRequired: ['GraphQL'], matchedPreferred: ['Docker'], missingPreferred: [],
  relevantExperience: { rating: 70, notes: ['Internship used Node.js'] }, keywordRecommendations: { addIfTrue: ['GraphQL'], learn: ['GraphQL'] },
  improvementPlan: [{ priority: 'high', action: 'Learn GraphQL basics', why: 'Required by the job' }], summary: 'Strong match on the core stack.',
  disclaimer: 'The match percentage is an estimate based on skills literally found in your resume. Only add skills to your resume that you genuinely have.', ...over,
});

export const GAP = (over: Partial<SkillGapDto> = {}): SkillGapDto => ({
  role: 'frontend', roleLabel: 'Frontend Developer', coveragePercent: 42,
  byCategory: [{ category: 'technical', have: 3, learning: 1, missing: 8, total: 12, percent: 40 }, { category: 'soft', have: 2, learning: 0, missing: 2, total: 4, percent: 55 }],
  skills: [
    { name: 'HTML', category: 'technical', importance: 3, status: 'have', source: 'self' }, { name: 'React', category: 'technical', importance: 3, status: 'have', source: 'resume' },
    { name: 'TypeScript', category: 'technical', importance: 3, status: 'missing' }, { name: 'Testing', category: 'technical', importance: 2, status: 'learning' },
    { name: 'Communication', category: 'soft', importance: 2, status: 'missing' },
  ],
  priorities: [{ name: 'TypeScript', category: 'technical', importance: 3, reason: 'Core skill that most employers expect for this role.' }], extraSkills: [{ key: 'blender', name: 'Blender', category: 'technical', status: 'have', source: 'self' }],
  basedOn: { resume: true, selfReported: true }, ...over,
});

const Q = (n: number, over: Record<string, unknown> = {}) => ({ id: `q${n}`, order: n, text: `Explain concept ${n} in React?`, type: 'technical', topic: n % 2 ? 'React hooks' : 'JavaScript', difficulty: 'intermediate', hint: 'Think about state', status: 'pending', answer: null, evaluation: null, expectedPoints: null, ...over });
export const EVAL = (score = 8) => ({ score, criteria: { correctness: score, depth: score - 1, clarity: score, structure: score - 1 }, strengths: ['Clear definition'], improvements: ['Add a concrete example'], improvedAnswer: 'A stronger answer defines the concept and shows an example.', followUps: ['How would you test it?'] });
export const SESSION = (over: Partial<InterviewSessionDto> = {}): InterviewSessionDto => ({ id: 'iv1', role: 'frontend', type: 'technical', difficulty: 'intermediate', status: 'active', questionCount: 3, answeredCount: 0, overallScore: null, summary: null, summaryUnavailable: false, startedAt: '2026-11-20T10:00:00Z', completedAt: null, questions: [Q(1), Q(2), Q(3)] as never, ...over });
export const ANSWERED = (n: number, score = 8) => Q(n, { status: 'answered', answer: 'My answer', evaluation: EVAL(score), expectedPoints: ['Defines it', 'Gives an example'] });

export const ROADMAP = (over: Partial<RoadmapDto> = {}): RoadmapDto => ({
  id: 'rm1', targetRole: 'frontend', goalStatement: 'Land an internship', durationWeeks: 2, hoursPerWeek: 6, status: 'active', summary: 'A focused two-week plan.', startedAt: '2026-11-20T10:00:00Z', currentWeek: 1,
  weeks: [
    { week: 1, title: 'Foundations', focus: 'HTML, CSS and JavaScript', goals: [{ id: 'g1', title: 'Build a landing page', description: 'Use semantic HTML', skill: 'HTML', type: 'project', estimatedHours: 3, done: false, doneAt: null }, { id: 'g2', title: 'Practise flexbox', description: '', skill: 'CSS', type: 'practice', estimatedHours: 2, done: true, doneAt: '2026-11-21T10:00:00Z' }] },
    { week: 2, title: 'React basics', focus: 'Components', goals: [{ id: 'g3', title: 'Build a todo app', description: '', skill: 'React', type: 'project', estimatedHours: 4, done: false, doneAt: null }] },
  ],
  progress: { totalGoals: 3, doneGoals: 1, percent: 33, hoursDone: 2, hoursTotal: 9 }, ...over,
});

export const DASH = (over: Partial<DashboardDto> = {}): DashboardDto => ({
  ai: { configured: true, message: null },
  resume: { hasResume: true, latestAnalysisId: 'an1', completenessScore: 82, atsScore: 71, targetRole: 'fullstack', analyzedAt: '2026-11-20T10:01:00Z', trend: [{ at: '2026-11-10T10:00:00Z', completeness: 60, ats: 50 }, { at: '2026-11-20T10:00:00Z', completeness: 82, ats: 71 }] },
  skills: { identified: ['React', 'Node.js'], toImprove: [{ name: 'TypeScript', importance: 3 }], targetRole: 'fullstack', coveragePercent: 55, byCategory: GAP().byCategory },
  interview: { sessions: 2, completed: 2, averageScore: 72, lastScore: 80, readinessPercent: 72 },
  goals: { active: [{ id: 'g1', title: 'Build a landing page', source: 'roadmap', week: 1 }, { id: 'sg1', title: 'Learn Docker basics', source: 'skill' }], roadmapPercent: 33 },
  readiness: { score: 68, basedOn: [{ key: 'ats', label: 'ATS estimate', value: 71, weight: 30 }, { key: 'resume', label: 'Resume completeness', value: 82, weight: 20 }, { key: 'skills', label: 'Skills coverage', value: 55, weight: 25 }, { key: 'interview', label: 'Interview practice', value: 72, weight: 25 }] },
  recentConversations: [{ id: 'c1', title: 'Resume tips', lastMessageAt: '2026-11-20T10:00:00Z' }],
  recentAnalyses: [{ id: 'an1', resumeName: 'priya-resume.pdf', completenessScore: 82, atsScore: 71, createdAt: '2026-11-20T10:00:00Z', status: 'completed' }],
  nextActions: [{ id: 'close-gap', title: 'Start learning TypeScript', description: 'You cover 55% of the skills.', to: '/app/ai/skills', priority: 'medium' }], ...over,
});
