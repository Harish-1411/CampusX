import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { AI_LIMITS, type ResumeDto } from '@campusx/shared';
import { env } from '../../config/env';
import { JobMatch, Resume, ResumeAnalysis, type ResumeDoc } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { buildMeta } from '../../utils/response';
import { toSkip } from '../../utils/pagination';
import { safeFileName } from '../chat/chat.sanitize';
import { loadOwned, owned, ownerFields } from './access';
import { assertSize, detectDocument } from './files/detect';
import { extractDocument } from './files/extract';
import { resumeStorage } from './files/storage';
import { parseResume } from './structure';

type Latest = NonNullable<ResumeDto['latestAnalysis']>;

export function toResumeDto(r: ResumeDoc | any, latest: Latest | null = null): ResumeDto {
  return {
    id: String(r._id), originalName: r.originalName, kind: r.kind, size: r.size, pageCount: r.pageCount ?? null, textLength: r.textLength ?? 0,
    warnings: r.warnings ?? [], createdAt: new Date(r.createdAt).toISOString(), latestAnalysis: latest,
  };
}

const toLatest = (a: any): Latest => ({ id: String(a._id), status: a.status, stage: a.stage, completenessScore: a.completenessScore ?? null, atsScore: a.atsScore ?? null, targetRole: a.targetRole, createdAt: new Date(a.createdAt).toISOString() });

export async function latestAnalysisFor(resumeIds: mongoose.Types.ObjectId[]): Promise<Map<string, Latest>> {
  if (!resumeIds.length) return new Map();
  const rows = await ResumeAnalysis.aggregate([
    { $match: { resumeId: { $in: resumeIds } } }, { $sort: { createdAt: -1 } },
    { $group: { _id: '$resumeId', doc: { $first: '$$ROOT' } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), toLatest(r.doc)]));
}

export async function uploadResume(auth: AuthContext, file: { name: string | undefined; data: Buffer }): Promise<ResumeDto> {
  if (!Buffer.isBuffer(file.data) || file.data.length === 0) throw Errors.badRequest('No file was received. Choose a PDF or DOCX resume.');
  assertSize(file.data);
  const count = await Resume.countDocuments(owned(auth));
  if (count >= env.RESUME_MAX_PER_USER) throw Errors.conflict(`You can keep up to ${env.RESUME_MAX_PER_USER} resumes. Delete an old one to upload a new one.`, 'RESUME_LIMIT_REACHED');

  const name = safeFileName(file.name);
  const { kind } = detectDocument(file.data, name, ['pdf', 'docx']); // by CONTENT; throws 400 on mismatch, macros, encryption, zip bombs
  const extracted = await extractDocument(file.data, kind); // throws 400 for scanned/empty/corrupt files BEFORE anything is stored

  const storageKey = await resumeStorage.put(file.data);
  try {
    const doc = await Resume.create({
      ...ownerFields(auth), originalName: name, kind, size: file.data.length, sha256: crypto.createHash('sha256').update(file.data).digest('hex'),
      storageKey, pageCount: extracted.pageCount, text: extracted.text, textLength: extracted.text.length, warnings: extracted.warnings,
    });
    return toResumeDto(doc);
  } catch (err) {
    await resumeStorage.remove(storageKey);
    throw err;
  }
}

export async function listResumes(auth: AuthContext, q: { page: number; limit: number }) {
  const filter = owned(auth);
  const [rows, total] = await Promise.all([Resume.find(filter).sort({ createdAt: -1 }).skip(toSkip(q)).limit(q.limit), Resume.countDocuments(filter)]);
  const latest = await latestAnalysisFor(rows.map((r) => r._id));
  return { items: rows.map((r) => toResumeDto(r, latest.get(String(r._id)) ?? null)), meta: buildMeta(q.page, q.limit, total) };
}

export async function getResume(auth: AuthContext, id: string): Promise<ResumeDto> {
  const doc = await loadOwned(Resume, auth, id);
  const latest = await latestAnalysisFor([doc._id]);
  return toResumeDto(doc, latest.get(String(doc._id)) ?? null);
}

/** The text exactly as a parser sees it, plus the structure CampusX detected: a faithful "ATS view" preview. */
export async function previewResume(auth: AuthContext, id: string) {
  const doc = await loadOwned(Resume, auth, id, '+text');
  const text = doc.text ?? '';
  const parsed = parseResume(text, { pageCount: doc.pageCount });
  return { id: String(doc._id), originalName: doc.originalName, text, structure: parsed.structure, sections: Object.keys(parsed.sections) };
}

export async function downloadResume(auth: AuthContext, id: string) {
  const doc = await loadOwned(Resume, auth, id);
  if (!(await resumeStorage.exists(doc.storageKey))) throw Errors.notFound('The stored file is no longer available.');
  const mime = doc.kind === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  return { data: await resumeStorage.read(doc.storageKey), name: doc.originalName, mime };
}

/** Removes the resume, its analyses and any job matches that used it, and overwrites the stored bytes. */
export async function deleteResume(auth: AuthContext, id: string) {
  const doc = await loadOwned(Resume, auth, id);
  await Promise.all([ResumeAnalysis.deleteMany({ resumeId: doc._id, userId: doc.userId }), JobMatch.deleteMany({ resumeId: doc._id, userId: doc.userId })]);
  await Resume.deleteOne({ _id: doc._id });
  await resumeStorage.remove(doc.storageKey);
  return { deleted: true };
}

export const RESUME_NAME_MAX = AI_LIMITS.titleMaxChars;
