import { z, type ZodType } from 'zod';
import { DIFFICULTIES, INTERVIEW_QUESTION_TYPES } from '@campusx/shared';

/**
 * Zod schemas for everything an AI provider is allowed to return. Models are good but not perfect, so these are
 * LENIENT about noise (a bad list item is dropped, over-long text is trimmed, a stray number becomes a string) and STRICT
 * about structure: a response with none of the required content is rejected, never stored.
 */
const NULLISH = /^(null|none|n\/a|na|nil|not (?:provided|mentioned|specified|available)|unknown|-)$/i;

export const text = (max: number) => z.union([z.string(), z.number()]).transform((v) => String(v).replace(/\s+/g, ' ').trim().slice(0, max));
export const optText = (max: number) =>
  z.union([z.string(), z.number(), z.null()]).optional().transform((v) => (v === null || v === undefined || String(v).trim() === '' || NULLISH.test(String(v).trim()) ? null : String(v).replace(/\s+/g, ' ').trim().slice(0, max)));

/** An array whose invalid items are silently dropped (and which tolerates the whole value being absent or malformed). */
export function list<T>(item: ZodType<T>, max: number) {
  return z.unknown().optional().transform((raw): T[] => {
    if (!Array.isArray(raw)) return [];
    const out: T[] = [];
    for (const x of raw) { const r = item.safeParse(x); if (r.success) out.push(r.data); if (out.length >= max) break; }
    return out;
  });
}
export const strList = (max: number, itemMax: number) => list(text(itemMax).refine((s) => s.length > 0), max);

const num = (min: number, max: number) => z.unknown().optional().transform((v): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace('%', '')) : NaN;
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : null;
});
export const score100 = num(0, 100);
export const score10 = num(0, 10);
const priority = z.unknown().optional().transform((v) => (v === 'high' || v === 'low' ? v : 'medium') as 'high' | 'medium' | 'low');
const oneOf = <T extends string>(values: readonly T[], fallback: T) => z.unknown().optional().transform((v): T => (typeof v === 'string' && (values as readonly string[]).includes(v.toLowerCase()) ? (v.toLowerCase() as T) : fallback));

const plan = list(z.object({ priority, action: text(260), why: text(260).catch('') }), 8);

// --- resume analysis -------------------------------------------------------
const experience = z.object({ title: text(120), organization: optText(120), period: optText(60), highlights: strList(8, 300) });
export const analysisSchema = z.object({
  name: optText(80), location: optText(100), summary: optText(700),
  education: list(z.object({ institution: text(160), degree: optText(140), field: optText(140), period: optText(60), grade: optText(40) }), 6),
  skills: z.object({ technical: strList(60, 50), soft: strList(15, 40) }).catch({ technical: [], soft: [] }),
  experience: list(experience, 8), internships: list(experience, 8),
  projects: list(z.object({ name: text(140), description: optText(500), technologies: strList(15, 40), highlights: strList(6, 300) }), 8),
  certifications: list(z.object({ name: text(160), issuer: optText(100), year: optText(20) }), 12),
  quality: z.object({ experience: score100, projects: score100, relevance: score100 }).catch({ experience: null, projects: null, relevance: null }),
  strengths: strList(8, 260), weaknesses: strList(8, 260), missingInformation: strList(10, 260),
  languageSuggestions: list(z.object({ original: text(320), suggestion: text(320), reason: text(260) }), 10),
  formattingRecommendations: strList(8, 260), atsSuggestions: strList(10, 260), actionPlan: plan,
}).refine((a) => a.education.length + a.skills.technical.length + a.experience.length + a.internships.length + a.projects.length > 0, { message: 'no resume content was extracted' });
export type AnalysisAi = z.infer<typeof analysisSchema>;

// --- job matching ----------------------------------------------------------
export const jobSchema = z.object({
  roleTitle: optText(120), seniority: optText(40),
  required: strList(30, 80), preferred: strList(30, 80), responsibilities: strList(10, 220),
  relevantExperience: z.object({ rating: score100, notes: strList(6, 260) }).catch({ rating: null, notes: [] }),
  keywordRecommendations: z.object({ addIfTrue: strList(12, 60), learn: strList(12, 60) }).catch({ addIfTrue: [], learn: [] }),
  improvementPlan: plan,
  summary: text(900).catch(''),
}).refine((j) => j.required.length + j.preferred.length > 0, { message: 'no skills were found in the job description' });
export type JobAi = z.infer<typeof jobSchema>;

// --- interviews ------------------------------------------------------------
export const questionsSchema = z.object({
  questions: list(z.object({
    text: text(900).refine((s) => s.length >= 10), type: oneOf(INTERVIEW_QUESTION_TYPES, 'technical'), topic: text(60).refine((s) => s.length > 0).catch('General'),
    difficulty: oneOf(DIFFICULTIES, 'intermediate'), hint: optText(300), expectedPoints: strList(8, 260),
  }), 15),
}).refine((q) => q.questions.length > 0, { message: 'no questions were generated' });

export const evaluationSchema = z.object({
  score: score10.refine((v) => v !== null, { message: 'missing score' }),
  criteria: z.object({ correctness: score10, depth: score10, clarity: score10, structure: score10 }).catch({ correctness: null, depth: null, clarity: null, structure: null }),
  strengths: strList(6, 300), improvements: strList(6, 300), improvedAnswer: text(2500).catch(''), followUps: strList(4, 240),
});

export const summarySchema = z.object({ overview: text(900), strengths: strList(5, 260), improvements: strList(5, 260), nextSteps: strList(5, 260) });

// --- roadmap ---------------------------------------------------------------
export const roadmapSchema = z.object({
  summary: text(1200).catch(''),
  weeks: list(z.object({
    week: z.unknown().optional().transform((v) => Number(v) || 0), title: text(140).refine((s) => s.length > 0), focus: text(300).catch(''),
    goals: list(z.object({
      title: text(150).refine((s) => s.length > 0), description: text(500).catch(''), skill: optText(60),
      type: oneOf(['learn', 'practice', 'project', 'interview', 'resume'] as const, 'learn'), estimatedHours: num(0.5, 40).transform((v) => v ?? 2),
    }), 8),
  }), 26),
}).refine((r) => r.weeks.some((w) => w.goals.length > 0), { message: 'the roadmap has no goals' });
