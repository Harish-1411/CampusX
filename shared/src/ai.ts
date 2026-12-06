/**
 * Slice 6 — AI Career platform: constants and API shapes shared by the server and the web client.
 * Nothing here contains secrets or provider details.
 */

export const CAREER_ROLES = [
  { id: 'frontend', label: 'Frontend Developer' },
  { id: 'backend', label: 'Backend Developer' },
  { id: 'fullstack', label: 'Full Stack Developer' },
  { id: 'ai_ml', label: 'AI/ML Engineer' },
  { id: 'data_analyst', label: 'Data Analyst' },
  { id: 'ui_ux', label: 'UI/UX Designer' },
  { id: 'cybersecurity', label: 'Cybersecurity Engineer' },
  { id: 'software_tester', label: 'Software Tester' },
] as const;
export type CareerRoleId = (typeof CAREER_ROLES)[number]['id'];
export const CAREER_ROLE_IDS = CAREER_ROLES.map((r) => r.id) as unknown as readonly [CareerRoleId, ...CareerRoleId[]];
export const careerRoleLabel = (id: string | null | undefined) => CAREER_ROLES.find((r) => r.id === id)?.label ?? (id ? id : 'General');

export const INTERVIEW_TYPES = ['technical', 'hr', 'scenario', 'coding', 'mixed'] as const;
export type InterviewType = (typeof INTERVIEW_TYPES)[number];
export const INTERVIEW_QUESTION_TYPES = ['technical', 'hr', 'scenario', 'coding'] as const;
export type InterviewQuestionType = (typeof INTERVIEW_QUESTION_TYPES)[number];
export const DIFFICULTIES = ['beginner', 'intermediate', 'advanced'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const AI_FEATURES = ['chat', 'resume_analysis', 'job_match', 'roadmap', 'interview_generate', 'interview_evaluate', 'interview_summary'] as const;
export type AiFeature = (typeof AI_FEATURES)[number];
export const AI_FEATURE_LABELS: Record<AiFeature, string> = {
  chat: 'AI assistant', resume_analysis: 'Resume analysis', job_match: 'Job matching', roadmap: 'Career roadmap',
  interview_generate: 'Interview questions', interview_evaluate: 'Answer evaluation', interview_summary: 'Interview summary',
};

export const SKILL_CATEGORIES = ['technical', 'soft'] as const;
export type SkillCategory = (typeof SKILL_CATEGORIES)[number];

export const AI_LIMITS = {
  resumeMaxBytes: 5 * 1024 * 1024,
  resumeMaxPages: 10,
  resumeTextMaxChars: 60_000,
  jobTextMaxChars: 15_000,
  jobTextMinChars: 80,
  chatMessageMaxChars: 4_000,
  answerMaxChars: 6_000,
  titleMaxChars: 120,
} as const;

/** Resume formats the analyzer accepts. Detection is by file CONTENT, never by the declared type. */
export const RESUME_MIME = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
} as const;
export const JOB_UPLOAD_EXTENSIONS = ['pdf', 'docx', 'txt'] as const;

/** Shown wherever an ATS score appears. Required by product rules: the score is an estimate, never a guarantee. */
export const ATS_DISCLAIMER =
  'This score is an estimate produced by CampusX to help you improve your resume. It is not a guarantee of how any employer’s applicant tracking system (ATS) will rank, parse or filter your resume.';

export const AI_PRIVACY_NOTE =
  'Your resume and conversations are private to you. Contact details (email, phone, ID numbers) are masked before text is sent to the AI provider, and your content is never used by CampusX to train models.';

// ---------------------------------------------------------------------------
// API shapes
// ---------------------------------------------------------------------------
export interface AiStatus {
  configured: boolean;
  provider: string | null;
  model: string | null;
  /** Names of the environment variables that still need a value. Never contains secrets. */
  missing: string[];
  message: string | null;
  limits: { dailyRequests: number; dailyTokens: number };
}

export type JobStage = 'queued' | 'extracting' | 'analyzing' | 'scoring' | 'done';
export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface ExtractedPersonal { name: string | null; email: string | null; phone: string | null; location: string | null; links: string[] }
export interface ExtractedEducation { institution: string; degree: string | null; field: string | null; period: string | null; grade: string | null }
export interface ExtractedExperience { title: string; organization: string | null; period: string | null; highlights: string[] }
export interface ExtractedProject { name: string; description: string | null; technologies: string[]; highlights: string[] }
export interface ExtractedCertification { name: string; issuer: string | null; year: string | null }
export interface ResumeExtraction {
  personal: ExtractedPersonal;
  summary: string | null;
  education: ExtractedEducation[];
  skills: { technical: string[]; soft: string[] };
  experience: ExtractedExperience[];
  internships: ExtractedExperience[];
  projects: ExtractedProject[];
  certifications: ExtractedCertification[];
}

export interface LanguageSuggestion { original: string; suggestion: string; reason: string }
export interface AtsCategory { key: string; label: string; score: number; weight: number; notes: string[] }
export interface AtsReport {
  overall: number;
  categories: AtsCategory[];
  strengths: string[];
  weaknesses: string[];
  matchedKeywords: string[];
  missingKeywords: string[];
  suggestions: string[];
  actionPlan: { priority: 'high' | 'medium' | 'low'; action: string; why: string }[];
  disclaimer: string;
}
export interface ResumeStructure {
  sectionsDetected: string[];
  missingSections: string[];
  wordCount: number;
  bulletCount: number;
  quantifiedBulletCount: number;
  actionVerbRatio: number;
  estimatedPages: number;
  hasEmail: boolean;
  hasPhone: boolean;
  hasLinks: boolean;
}

export interface ResumeAnalysisDto {
  id: string;
  resumeId: string;
  resumeName?: string;
  targetRole: string;
  status: JobStatus;
  stage: JobStage;
  error: { code: string; message: string } | null;
  createdAt: string;
  completedAt: string | null;
  completenessScore: number | null;
  atsScore: number | null;
  skillsCount: number | null;
  injectionSuspected: boolean;
  extracted?: ResumeExtraction;
  structure?: ResumeStructure;
  languageSuggestions?: LanguageSuggestion[];
  missingInformation?: string[];
  formattingRecommendations?: string[];
  ats?: AtsReport;
  model?: string | null;
}

export interface ResumeDto {
  id: string;
  originalName: string;
  kind: 'pdf' | 'docx';
  size: number;
  pageCount: number | null;
  textLength: number;
  warnings: string[];
  createdAt: string;
  latestAnalysis: Pick<ResumeAnalysisDto, 'id' | 'status' | 'stage' | 'completenessScore' | 'atsScore' | 'targetRole' | 'createdAt'> | null;
}

export interface JobDescriptionDto { id: string; title: string; company: string | null; source: 'paste' | 'upload'; textLength: number; createdAt: string; text?: string }

export interface JobMatchDto {
  id: string;
  jobId: string;
  resumeId: string;
  jobTitle?: string;
  resumeName?: string;
  status: JobStatus;
  stage: JobStage;
  error: { code: string; message: string } | null;
  createdAt: string;
  completedAt: string | null;
  matchPercentage: number | null;
  requirements?: { required: string[]; preferred: string[]; responsibilities: string[]; seniority: string | null; roleTitle: string | null };
  matchedRequired?: string[];
  missingRequired?: string[];
  matchedPreferred?: string[];
  missingPreferred?: string[];
  relevantExperience?: { rating: number; notes: string[] };
  keywordRecommendations?: { addIfTrue: string[]; learn: string[] };
  improvementPlan?: { priority: 'high' | 'medium' | 'low'; action: string; why: string }[];
  summary?: string;
  disclaimer?: string;
}

export interface SkillEntry { key: string; name: string; category: SkillCategory; status: 'have' | 'learning'; source: 'self' | 'resume'; updatedAt?: string }
export interface LearningGoal { id: string; title: string; skill: string | null; status: 'todo' | 'in_progress' | 'done'; dueDate: string | null; completedAt: string | null; createdAt: string }
export interface SkillProfileDto { targetRole: string | null; skills: SkillEntry[]; goals: LearningGoal[] }
export interface GapSkill { name: string; category: SkillCategory; importance: 1 | 2 | 3; status: 'have' | 'learning' | 'missing'; source?: 'self' | 'resume' }
export interface SkillGapDto {
  role: string;
  roleLabel: string;
  coveragePercent: number;
  byCategory: { category: SkillCategory; have: number; learning: number; missing: number; total: number; percent: number }[];
  skills: GapSkill[];
  priorities: { name: string; category: SkillCategory; importance: 1 | 2 | 3; reason: string }[];
  extraSkills: SkillEntry[];
  basedOn: { resume: boolean; selfReported: boolean };
}

export interface RoadmapGoal { id: string; title: string; description: string; skill: string | null; type: 'learn' | 'practice' | 'project' | 'interview' | 'resume'; estimatedHours: number; done: boolean; doneAt: string | null }
export interface RoadmapWeek { week: number; title: string; focus: string; goals: RoadmapGoal[] }
export interface RoadmapDto {
  id: string;
  targetRole: string;
  goalStatement: string | null;
  durationWeeks: number;
  hoursPerWeek: number;
  status: 'active' | 'archived' | 'completed';
  summary: string;
  weeks: RoadmapWeek[];
  startedAt: string;
  currentWeek: number;
  progress: { totalGoals: number; doneGoals: number; percent: number; hoursDone: number; hoursTotal: number };
}
export interface HistoryEvent { id: string; at: string; type: string; message: string }

export interface InterviewEvaluation {
  score: number; // 0-10
  criteria: { correctness: number; depth: number; clarity: number; structure: number };
  strengths: string[];
  improvements: string[];
  improvedAnswer: string;
  followUps: string[];
}
export interface InterviewQuestionDto {
  id: string;
  order: number;
  text: string;
  type: InterviewQuestionType;
  topic: string;
  difficulty: Difficulty;
  hint: string | null;
  status: 'pending' | 'answered' | 'skipped';
  answer: string | null;
  evaluation: InterviewEvaluation | null;
  /** Revealed only after the question has been answered or skipped. */
  expectedPoints: string[] | null;
}
export interface InterviewSessionDto {
  id: string;
  role: string;
  type: InterviewType;
  difficulty: Difficulty;
  status: 'active' | 'completed';
  questionCount: number;
  answeredCount: number;
  overallScore: number | null;
  summary: { overview: string; strengths: string[]; improvements: string[]; nextSteps: string[] } | null;
  summaryUnavailable: boolean;
  startedAt: string;
  completedAt: string | null;
  questions?: InterviewQuestionDto[];
}
export interface InterviewAnalytics {
  sessions: number;
  answered: number;
  averageScore: number | null;
  byTopic: { topic: string; average: number; answered: number }[];
  byType: { type: string; average: number; answered: number }[];
  byDifficulty: { difficulty: string; average: number; answered: number }[];
  trend: { sessionId: string; at: string; role: string; score: number }[];
}

export interface NextAction { id: string; title: string; description: string; to: string; priority: 'high' | 'medium' | 'low' }
export interface DashboardDto {
  ai: Pick<AiStatus, 'configured' | 'message'>;
  resume: { hasResume: boolean; latestAnalysisId: string | null; completenessScore: number | null; atsScore: number | null; targetRole: string | null; analyzedAt: string | null; trend: { at: string; completeness: number | null; ats: number | null }[] };
  skills: { identified: string[]; toImprove: { name: string; importance: number }[]; targetRole: string | null; coveragePercent: number | null; byCategory: SkillGapDto['byCategory'] };
  interview: { sessions: number; completed: number; averageScore: number | null; lastScore: number | null; readinessPercent: number | null };
  goals: { active: { id: string; title: string; source: 'roadmap' | 'skill'; week?: number }[]; roadmapPercent: number | null };
  readiness: { score: number | null; basedOn: { key: string; label: string; value: number; weight: number }[] };
  recentConversations: { id: string; title: string; lastMessageAt: string }[];
  recentAnalyses: { id: string; resumeName: string; completenessScore: number | null; atsScore: number | null; createdAt: string; status: JobStatus }[];
  nextActions: NextAction[];
}

export interface UsageDto {
  today: { requests: number; tokens: number; requestLimit: number; tokenLimit: number; resetsAt: string };
  last30Days: { day: string; requests: number; tokens: number }[];
  byFeature: { feature: AiFeature; requests: number; tokens: number; errors: number }[];
  totals: { requests: number; tokens: number; errors: number; averageLatencyMs: number };
}
export interface UsageCallDto { id: string; feature: AiFeature; status: 'success' | 'error' | 'rate_limited' | 'blocked'; model: string | null; inputTokens: number; outputTokens: number; latencyMs: number; errorCode: string | null; streamed: boolean; createdAt: string }

export interface AiConversationDto { id: string; title: string; messageCount: number; lastMessageAt: string; createdAt: string }
export interface AiMessageDto { id: string; conversationId: string; seq: number; role: 'user' | 'assistant'; content: string; status: 'complete' | 'stopped'; createdAt: string }
