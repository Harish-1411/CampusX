import type { CareerRoleId, ResumeAnalysisDto } from '@campusx/shared';
import { CAREER_ROLE_IDS } from '@campusx/shared';
import { Resume, ResumeAnalysis, type ResumeAnalysisDoc } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { buildMeta } from '../../utils/response';
import { toSkip } from '../../utils/pagination';
import { loadOwned, owned, ownerFields, oid } from './access';
import { buildAnalysisResult } from './analysis.core';
import { createAi } from './guard';
import { completeJson } from './json';
import { publicError, runInBackground, STALE_JOB_MS } from './jobs';
import { analysisPrompt } from './prompts';
import { getAiProvider } from './provider';
import { analysisSchema } from './schemas';
import { detectInjection, redactForAi } from './security';

export function toAnalysisDto(a: ResumeAnalysisDoc | any, resumeName?: string, full = true): ResumeAnalysisDto {
  const done = a.status === 'completed';
  return {
    id: String(a._id), resumeId: String(a.resumeId), resumeName, targetRole: a.targetRole, status: a.status, stage: a.stage, error: a.error?.code ? { code: a.error.code, message: a.error.message } : null,
    createdAt: new Date(a.createdAt).toISOString(), completedAt: a.completedAt ? new Date(a.completedAt).toISOString() : null,
    completenessScore: a.completenessScore ?? null, atsScore: a.atsScore ?? null, skillsCount: a.skillsCount ?? null, injectionSuspected: !!a.injectionSuspected, model: a.model ?? null,
    ...(done && full ? { extracted: a.extracted, structure: a.structure, languageSuggestions: a.languageSuggestions ?? [], missingInformation: a.missingInformation ?? [], formattingRecommendations: a.formattingRecommendations ?? [], ats: a.ats } : {}),
  };
}

/** Marks a job that has been "processing" for too long (e.g. the server restarted) as failed so the student can retry. */
async function failStaleAnalysis(a: ResumeAnalysisDoc) {
  if (!a.active || Date.now() - new Date((a as any).updatedAt).getTime() < STALE_JOB_MS) return a;
  a.status = 'failed'; a.active = false; a.error = { code: 'AI_JOB_INTERRUPTED', message: 'This analysis was interrupted. Please start it again.' } as any;
  await a.save();
  return a;
}

export async function startAnalysis(auth: AuthContext, resumeId: string, targetRole: string): Promise<ResumeAnalysisDto> {
  getAiProvider(); // clear 503 AI_NOT_CONFIGURED up front, before any record is created
  const resume = await loadOwned(Resume, auth, resumeId);
  const stale = await ResumeAnalysis.findOne({ resumeId: resume._id, active: true });
  if (stale) await failStaleAnalysis(stale);
  let doc: ResumeAnalysisDoc;
  try {
    doc = await ResumeAnalysis.create({ ...ownerFields(auth), resumeId: resume._id, targetRole, status: 'queued', stage: 'queued', active: true });
  } catch (err: any) {
    if (err?.code === 11000) throw Errors.conflict('This resume is already being analyzed. Wait for it to finish.', 'ANALYSIS_IN_PROGRESS');
    throw err;
  }
  const id = String(doc._id);
  runInBackground(id, () => runAnalysis(id));
  return toAnalysisDto(doc, resume.originalName, false);
}

async function runAnalysis(id: string) {
  const doc = await ResumeAnalysis.findById(id);
  if (!doc) return;
  const actor = { userId: String(doc.userId), collegeId: doc.collegeId ? String(doc.collegeId) : null };
  try {
    doc.status = 'processing'; doc.stage = 'extracting'; doc.startedAt = new Date(); await doc.save();
    const resume = await Resume.findOne({ _id: doc.resumeId, userId: doc.userId }).select('+text');
    if (!resume?.text) throw Errors.notFound('The resume for this analysis no longer exists.');
    const text = resume.text;
    const suspected = detectInjection(text).suspected || resume.warnings.some((w) => /invisible characters/i.test(w));
    const redacted = redactForAi(text).text; // contact details & ID numbers never reach the provider

    doc.stage = 'analyzing'; await doc.save();
    const ai = createAi(actor, 'resume_analysis', 'heavy');
    const p = analysisPrompt({ resumeText: redacted, targetRole: doc.targetRole });
    const out = await completeJson(ai, { system: p.system, messages: [{ role: 'user', content: p.user }] }, analysisSchema);

    doc.stage = 'scoring'; await doc.save();
    const role = (CAREER_ROLE_IDS as readonly string[]).includes(doc.targetRole) ? (doc.targetRole as CareerRoleId) : 'general';
    const r = buildAnalysisResult({ text, pageCount: resume.pageCount ?? null, hasTables: resume.warnings.some((w) => /uses tables/i.test(w)), ai: out.data, targetRole: role, extraSuspicion: suspected });

    Object.assign(doc, {
      status: 'completed', stage: 'done', active: false, completedAt: new Date(), model: out.model, inputTokens: out.inputTokens, outputTokens: out.outputTokens, error: null,
      completenessScore: r.completenessScore, atsScore: r.ats.overall, skillsCount: r.skillsCount, injectionSuspected: r.injectionSuspected,
      extracted: r.extracted, structure: r.structure, languageSuggestions: r.languageSuggestions, missingInformation: r.missingInformation, formattingRecommendations: r.formattingRecommendations, ats: r.ats,
    });
    await doc.save();
    if (r.droppedUngrounded) console.info(`[ai] analysis ${id}: discarded ${r.droppedUngrounded} AI-claimed item(s) not present in the resume`);
  } catch (err) {
    await ResumeAnalysis.updateOne({ _id: doc._id }, { $set: { status: 'failed', active: false, error: publicError(err) } });
  }
}

export async function getAnalysis(auth: AuthContext, id: string): Promise<ResumeAnalysisDto> {
  const doc = await loadOwned(ResumeAnalysis, auth, id);
  await failStaleAnalysis(doc);
  const resume = await Resume.findById(doc.resumeId).select('originalName');
  return toAnalysisDto(doc, resume?.originalName);
}

export async function getAts(auth: AuthContext, id: string) {
  const a = await getAnalysis(auth, id);
  if (a.status !== 'completed' || !a.ats) throw Errors.conflict('This analysis has not finished yet.', 'ANALYSIS_NOT_READY');
  return { analysisId: a.id, targetRole: a.targetRole, ...a.ats };
}

export async function listAnalyses(auth: AuthContext, q: { page: number; limit: number; resumeId?: string }) {
  const filter = owned(auth, q.resumeId ? { resumeId: oid(q.resumeId) } : {});
  const [rows, total] = await Promise.all([ResumeAnalysis.find(filter).select('-extracted -structure -languageSuggestions -ats').sort({ createdAt: -1 }).skip(toSkip(q)).limit(q.limit), ResumeAnalysis.countDocuments(filter)]);
  const names = new Map((await Resume.find({ _id: { $in: rows.map((r) => r.resumeId) } }).select('originalName')).map((r) => [String(r._id), r.originalName]));
  return { items: rows.map((r) => toAnalysisDto(r, names.get(String(r.resumeId)), false)), meta: buildMeta(q.page, q.limit, total) };
}

export async function deleteAnalysis(auth: AuthContext, id: string) {
  const doc = await loadOwned(ResumeAnalysis, auth, id);
  if (doc.active) throw Errors.conflict('This analysis is still running.', 'ANALYSIS_IN_PROGRESS');
  await ResumeAnalysis.deleteOne({ _id: doc._id });
  return { deleted: true };
}

/** Latest finished analysis for the student (used by the dashboard, skills gap and chat context). */
export const latestCompleted = (auth: Pick<AuthContext, 'userId' | 'collegeId'>) => ResumeAnalysis.findOne(owned(auth, { status: 'completed' })).sort({ createdAt: -1 });

