import { z } from 'zod';
import { AI_LIMITS, CAREER_ROLE_IDS, DIFFICULTIES, INTERVIEW_TYPES, SKILL_CATEGORIES } from '@campusx/shared';
import { objectId, pageQuery } from '../../utils/validation';

export const idParam = z.object({ id: objectId });
export const pageOnly = z.object({ ...pageQuery });
const bool = z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]);
const role = z.enum(CAREER_ROLE_IDS as unknown as [string, ...string[]]);
const title = z.string().trim().min(1).max(AI_LIMITS.titleMaxChars);

// chat
export const sendBody = z.object({ conversationId: objectId.optional(), message: z.string().trim().min(1, 'Write a message first').max(AI_LIMITS.chatMessageMaxChars, `Messages can be at most ${AI_LIMITS.chatMessageMaxChars} characters`), stream: bool.optional() }).strict();
export const regenerateBody = z.object({ stream: bool.optional() }).strict();
export const renameBody = z.object({ title }).strict();
export const conversationsQuery = z.object({ ...pageQuery, limit: z.coerce.number().int().min(1).max(100).default(30), q: z.string().trim().max(100).optional() });
export const messagesQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), before: z.coerce.number().int().min(1).optional() });

// resumes & analysis
export const analyzeBody = z.object({ targetRole: z.union([role, z.literal('general')]).default('general') }).strict();
export const analysesQuery = z.object({ ...pageQuery, resumeId: objectId.optional() });

// jobs
export const createJobBody = z.object({ title: z.string().trim().min(2).max(150), company: z.string().trim().max(150).optional().nullable(), text: z.string().min(1).max(AI_LIMITS.jobTextMaxChars * 2) }).strict();
export const jobUploadQuery = z.object({ title: z.string().trim().max(150).optional(), company: z.string().trim().max(150).optional() });
export const matchBody = z.object({ resumeId: objectId }).strict();
export const matchesQuery = z.object({ ...pageQuery, jobId: objectId.optional() });

// skills
export const roleBody = z.object({ targetRole: role.nullable() }).strict();
export const gapQuery = z.object({ role: role.optional() });
export const skillBody = z.object({ name: z.string().trim().min(2).max(60), category: z.enum(SKILL_CATEGORIES).optional(), status: z.enum(['have', 'learning']) }).strict();
export const skillKeyParam = z.object({ key: z.string().trim().min(1).max(60) });
export const goalBody = z.object({ title: z.string().trim().min(3).max(140), skill: z.string().trim().max(60).optional().nullable(), dueDate: z.coerce.date().optional().nullable() }).strict();
export const goalPatchBody = z.object({ title: z.string().trim().min(3).max(140).optional(), status: z.enum(['todo', 'in_progress', 'done']).optional(), dueDate: z.coerce.date().nullable().optional(), markSkillAcquired: z.boolean().optional() }).strict();
export const goalParam = z.object({ goalId: objectId });

// roadmap
export const roadmapBody = z.object({ targetRole: role, goalStatement: z.string().trim().max(400).optional().nullable(), durationWeeks: z.coerce.number().int().min(2).max(16).default(8), hoursPerWeek: z.coerce.number().int().min(1).max(40).default(8) }).strict();
export const goalDoneBody = z.object({ done: z.boolean() }).strict();

// interviews
export const startInterviewBody = z.object({ role, type: z.enum(INTERVIEW_TYPES), difficulty: z.enum(DIFFICULTIES), questionCount: z.coerce.number().int().min(3).max(10).default(5) }).strict();
export const interviewsQuery = z.object({ ...pageQuery, status: z.enum(['active', 'completed']).optional() });
export const answerBody = z.object({ answer: z.string().min(1).max(AI_LIMITS.answerMaxChars * 2) }).strict();
export const questionParams = z.object({ id: objectId, qid: objectId });
