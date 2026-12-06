import type { JobDescriptionDto, JobMatchDto } from '@campusx/shared';
import { AI_LIMITS } from '@campusx/shared';
import { JobDescription, JobMatch, Resume, type JobMatchDoc } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { buildMeta } from '../../utils/response';
import { toSkip } from '../../utils/pagination';
import { safeFileName } from '../chat/chat.sanitize';
import { loadOwned, owned, ownerFields, oid } from './access';
import { assertSize, detectDocument } from './files/detect';
import { extractDocument } from './files/extract';
import { createAi } from './guard';
import { completeJson } from './json';
import { publicError, runInBackground, STALE_JOB_MS } from './jobs';
import { jobPrompt } from './prompts';
import { getAiProvider } from './provider';
import { jobSchema } from './schemas';
import { normalizeForSearch, redactForAi, sanitizeText, sourceContains } from './security';
import { canonicalSkill, skillPresent } from './taxonomy';

const MAX_JOBS = 50;

export function toJobDto(j: any, withText = false): JobDescriptionDto {
  return { id: String(j._id), title: j.title, company: j.company ?? null, source: j.source, textLength: j.textLength ?? 0, createdAt: new Date(j.createdAt).toISOString(), ...(withText ? { text: j.text } : {}) };
}

export async function createJob(auth: AuthContext, input: { title: string; company?: string | null; text: string }) {
  const text = sanitizeText(input.text, AI_LIMITS.jobTextMaxChars);
  if (text.length < AI_LIMITS.jobTextMinChars) throw Errors.badRequest(`The job description is too short. Paste at least ${AI_LIMITS.jobTextMinChars} characters.`);
  if (await JobDescription.countDocuments(owned(auth)) >= MAX_JOBS) throw Errors.conflict(`You can keep up to ${MAX_JOBS} job descriptions. Delete some to add more.`, 'JOB_LIMIT_REACHED');
  const doc = await JobDescription.create({ ...ownerFields(auth), title: input.title, company: input.company ?? null, source: 'paste', text, textLength: text.length });
  return toJobDto(doc);
}

export async function uploadJob(auth: AuthContext, file: { name: string | undefined; data: Buffer }, meta: { title?: string; company?: string | null }) {
  assertSize(file.data, 3 * 1024 * 1024);
  const name = safeFileName(file.name);
  const { kind } = detectDocument(file.data, name, ['pdf', 'docx', 'txt']);
  const ex = await extractDocument(file.data, kind, AI_LIMITS.jobTextMaxChars);
  if (await JobDescription.countDocuments(owned(auth)) >= MAX_JOBS) throw Errors.conflict(`You can keep up to ${MAX_JOBS} job descriptions. Delete some to add more.`, 'JOB_LIMIT_REACHED');
  const doc = await JobDescription.create({ ...ownerFields(auth), title: (meta.title || name.replace(/\.[^.]+$/, '')).slice(0, 150), company: meta.company ?? null, source: 'upload', originalName: name, text: ex.text, textLength: ex.text.length });
  return toJobDto(doc);
}

export async function listJobs(auth: AuthContext, q: { page: number; limit: number }) {
  const filter = owned(auth);
  const [rows, total] = await Promise.all([JobDescription.find(filter).sort({ createdAt: -1 }).skip(toSkip(q)).limit(q.limit), JobDescription.countDocuments(filter)]);
  return { items: rows.map((r) => toJobDto(r)), meta: buildMeta(q.page, q.limit, total) };
}
export async function getJob(auth: AuthContext, id: string) { return toJobDto(await loadOwned(JobDescription, auth, id, '+text'), true); }
export async function deleteJob(auth: AuthContext, id: string) {
  const doc = await loadOwned(JobDescription, auth, id);
  await Promise.all([JobMatch.deleteMany({ jobId: doc._id, userId: doc.userId }), JobDescription.deleteOne({ _id: doc._id })]);
  return { deleted: true };
}

export function toMatchDto(m: JobMatchDoc | any, names: { job?: string; resume?: string } = {}, full = true): JobMatchDto {
  const done = m.status === 'completed';
  return {
    id: String(m._id), jobId: String(m.jobId), resumeId: String(m.resumeId), jobTitle: names.job, resumeName: names.resume, status: m.status, stage: m.stage,
    error: m.error?.code ? { code: m.error.code, message: m.error.message } : null, createdAt: new Date(m.createdAt).toISOString(), completedAt: m.completedAt ? new Date(m.completedAt).toISOString() : null,
    matchPercentage: m.matchPercentage ?? null,
    ...(done && full ? { requirements: m.requirements, matchedRequired: m.matchedRequired, missingRequired: m.missingRequired, matchedPreferred: m.matchedPreferred, missingPreferred: m.missingPreferred, relevantExperience: m.relevantExperience, keywordRecommendations: m.keywordRecommendations, improvementPlan: m.improvementPlan, summary: m.summary, disclaimer: MATCH_DISCLAIMER } : {}),
  };
}

export const MATCH_DISCLAIMER = 'The match percentage is an estimate based on skills literally found in your resume and an AI judgement of relevance. It does not predict whether an employer will shortlist you. Only add skills to your resume that you genuinely have.';

export async function startMatch(auth: AuthContext, jobId: string, resumeId: string): Promise<JobMatchDto> {
  getAiProvider();
  const [job, resume] = await Promise.all([loadOwned(JobDescription, auth, jobId), loadOwned(Resume, auth, resumeId)]);
  const stale = await JobMatch.findOne({ jobId: job._id, resumeId: resume._id, active: true });
  if (stale && Date.now() - new Date((stale as any).updatedAt).getTime() >= STALE_JOB_MS) { stale.status = 'failed'; stale.active = false; stale.error = { code: 'AI_JOB_INTERRUPTED', message: 'This match was interrupted. Please start it again.' } as any; await stale.save(); }
  let doc: JobMatchDoc;
  try { doc = await JobMatch.create({ ...ownerFields(auth), jobId: job._id, resumeId: resume._id, status: 'queued', stage: 'queued', active: true }); }
  catch (err: any) {
    if (err?.code === 11000) throw Errors.conflict('This resume is already being matched against this job. Wait for it to finish.', 'MATCH_IN_PROGRESS');
    throw err;
  }
  const id = String(doc._id);
  runInBackground(id, () => runMatch(id));
  return toMatchDto(doc, { job: job.title, resume: resume.originalName }, false);
}

/** De-duplicate by canonical identity ("ReactJS" = "React") but keep the wording the job description used ("AWS" stays "AWS"). */
const uniqSkills = (names: string[]) => { const seen = new Set<string>(); return names.map((n) => n.trim()).filter((n) => { const k = canonicalSkill(n).key; return k && !seen.has(k) && seen.add(k); }); };

async function runMatch(id: string) {
  const doc = await JobMatch.findById(id);
  if (!doc) return;
  const actor = { userId: String(doc.userId), collegeId: doc.collegeId ? String(doc.collegeId) : null };
  try {
    doc.status = 'processing'; doc.stage = 'extracting'; await doc.save();
    const [job, resume] = await Promise.all([JobDescription.findOne({ _id: doc.jobId, userId: doc.userId }).select('+text'), Resume.findOne({ _id: doc.resumeId, userId: doc.userId }).select('+text')]);
    if (!job?.text || !resume?.text) throw Errors.notFound('The job description or resume no longer exists.');

    doc.stage = 'analyzing'; await doc.save();
    const ai = createAi(actor, 'job_match', 'heavy');
    const p = jobPrompt({ jobText: job.text, resumeText: redactForAi(resume.text).text, jobTitle: job.title });
    const out = await completeJson(ai, { system: p.system, messages: [{ role: 'user', content: p.user }] }, jobSchema);

    doc.stage = 'scoring'; await doc.save();
    const jd = normalizeForSearch(job.text);
    // Requirements must come from the job description itself.
    const grounded = (names: string[]) => uniqSkills(names.filter((n) => sourceContains(jd, n) || skillPresent(job.text!, n)));
    const required = grounded(out.data.required);
    const reqKeys = new Set(required.map((n) => canonicalSkill(n).key));
    const preferred = grounded(out.data.preferred).filter((n) => !reqKeys.has(canonicalSkill(n).key));
    const split = (names: string[]) => ({ matched: names.filter((n) => skillPresent(resume.text!, n)), missing: names.filter((n) => !skillPresent(resume.text!, n)) });
    const req = split(required), pref = split(preferred);
    if (!required.length && !preferred.length) throw Errors.badRequest('No skills could be identified in this job description. Paste the full description including its requirements.');

    const rating = out.data.relevantExperience.rating;
    const parts = [
      ...(required.length ? [{ w: 65, v: (req.matched.length / required.length) * 100 }] : []),
      ...(preferred.length ? [{ w: 15, v: (pref.matched.length / preferred.length) * 100 }] : []),
      ...(rating !== null ? [{ w: 20, v: rating }] : []),
    ];
    const matchPercentage = Math.round(parts.reduce((a, x) => a + x.w * x.v, 0) / parts.reduce((a, x) => a + x.w, 0));

    // Recommendations may only name keywords that the JOB wants and the RESUME lacks.
    const missingAll = new Map([...req.missing, ...pref.missing].map((n) => [canonicalSkill(n).key, n]));
    const pick = (names: string[]) => uniqSkills(names).map((n) => missingAll.get(canonicalSkill(n).key)).filter((n): n is string => !!n);
    let addIfTrue = pick(out.data.keywordRecommendations.addIfTrue);
    let learn = pick(out.data.keywordRecommendations.learn).filter((n) => req.missing.includes(n));
    if (!addIfTrue.length) addIfTrue = [...missingAll.values()].slice(0, 8);
    if (!learn.length) learn = req.missing.slice(0, 6);

    Object.assign(doc, {
      status: 'completed', stage: 'done', active: false, completedAt: new Date(), model: out.model, inputTokens: out.inputTokens, outputTokens: out.outputTokens, error: null,
      matchPercentage, requirements: { required, preferred, responsibilities: out.data.responsibilities, seniority: out.data.seniority, roleTitle: out.data.roleTitle },
      matchedRequired: req.matched, missingRequired: req.missing, matchedPreferred: pref.matched, missingPreferred: pref.missing,
      relevantExperience: { rating: rating ?? 0, notes: out.data.relevantExperience.notes }, keywordRecommendations: { addIfTrue, learn },
      improvementPlan: out.data.improvementPlan, summary: out.data.summary,
    });
    await doc.save();
  } catch (err) {
    await JobMatch.updateOne({ _id: doc._id }, { $set: { status: 'failed', active: false, error: publicError(err) } });
  }
}

export async function getMatch(auth: AuthContext, id: string) {
  const doc = await loadOwned(JobMatch, auth, id);
  if (doc.active && Date.now() - new Date((doc as any).updatedAt).getTime() >= STALE_JOB_MS) { doc.status = 'failed'; doc.active = false; doc.error = { code: 'AI_JOB_INTERRUPTED', message: 'This match was interrupted. Please start it again.' } as any; await doc.save(); }
  const [job, resume] = await Promise.all([JobDescription.findById(doc.jobId).select('title'), Resume.findById(doc.resumeId).select('originalName')]);
  return toMatchDto(doc, { job: job?.title, resume: resume?.originalName });
}

export async function listMatches(auth: AuthContext, q: { page: number; limit: number; jobId?: string }) {
  const filter = owned(auth, q.jobId ? { jobId: oid(q.jobId) } : {});
  const [rows, total] = await Promise.all([JobMatch.find(filter).select('-requirements -improvementPlan -relevantExperience -keywordRecommendations').sort({ createdAt: -1 }).skip(toSkip(q)).limit(q.limit), JobMatch.countDocuments(filter)]);
  const [jobs, resumes] = await Promise.all([JobDescription.find({ _id: { $in: rows.map((r) => r.jobId) } }).select('title'), Resume.find({ _id: { $in: rows.map((r) => r.resumeId) } }).select('originalName')]);
  const jn = new Map(jobs.map((j) => [String(j._id), j.title])), rn = new Map(resumes.map((r) => [String(r._id), r.originalName]));
  return { items: rows.map((r) => toMatchDto(r, { job: jn.get(String(r.jobId)), resume: rn.get(String(r.resumeId)) }, false)), meta: buildMeta(q.page, q.limit, total) };
}

export async function deleteMatch(auth: AuthContext, id: string) {
  const doc = await loadOwned(JobMatch, auth, id);
  if (doc.active) throw Errors.conflict('This match is still running.', 'MATCH_IN_PROGRESS');
  await JobMatch.deleteOne({ _id: doc._id });
  return { deleted: true };
}
