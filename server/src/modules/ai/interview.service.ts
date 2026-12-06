import mongoose from 'mongoose';
import type { InterviewAnalytics, InterviewEvaluation, InterviewQuestionDto, InterviewSessionDto, InterviewType, Difficulty } from '@campusx/shared';
import { AI_LIMITS } from '@campusx/shared';
import { InterviewQuestion, InterviewSession, type InterviewQuestionDoc, type InterviewSessionDoc } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { buildMeta } from '../../utils/response';
import { toSkip } from '../../utils/pagination';
import { loadOwned, owned, ownerFields, oid } from './access';
import { latestCompleted } from './analysis.service';
import { createAi } from './guard';
import { completeJson } from './json';
import { evaluatePrompt, questionsPrompt, summaryPrompt } from './prompts';
import { evaluationSchema, questionsSchema, summarySchema } from './schemas';
import { redactChatMessage, sanitizeText } from './security';
import { getProfileDoc } from './skills.service';
import { isRoleId } from './taxonomy';

type A = Pick<AuthContext, 'userId' | 'collegeId'>;
const round1 = (n: number) => Math.round(n * 10) / 10;

export function toQuestionDto(q: InterviewQuestionDoc | any): InterviewQuestionDto {
  const revealed = q.status !== 'pending';
  return {
    id: String(q._id), order: q.order, text: q.text, type: q.type, topic: q.topic, difficulty: q.difficulty, hint: q.hint ?? null, status: q.status,
    answer: q.answer ?? null, evaluation: (q.evaluation as InterviewEvaluation | null) ?? null, expectedPoints: revealed ? (q.expectedPoints ?? []) : null,
  };
}
export function toSessionDto(s: InterviewSessionDoc | any, questions?: any[]): InterviewSessionDto {
  return {
    id: String(s._id), role: s.role, type: s.type, difficulty: s.difficulty, status: s.status, questionCount: s.questionCount, answeredCount: s.answeredCount, overallScore: s.overallScore ?? null,
    summary: s.summary ?? null, summaryUnavailable: !!s.summaryUnavailable, startedAt: new Date(s.startedAt).toISOString(), completedAt: s.completedAt ? new Date(s.completedAt).toISOString() : null,
    ...(questions ? { questions: questions.map(toQuestionDto) } : {}),
  };
}

export async function startInterview(auth: AuthContext, input: { role: string; type: InterviewType; difficulty: Difficulty; questionCount: number }): Promise<InterviewSessionDto> {
  if (!isRoleId(input.role)) throw Errors.badRequest('Choose a valid role.');
  const [profile, analysis, recent] = await Promise.all([
    getProfileDoc(auth), latestCompleted(auth),
    InterviewQuestion.find(owned(auth, { }) ).sort({ createdAt: -1 }).limit(15).select('text'),
  ]);
  const skills = [...new Set([...profile.skills.map((s) => s.name), ...(((analysis?.extracted as any)?.skills?.technical as string[] | undefined) ?? [])])];
  const p = questionsPrompt({ role: input.role, type: input.type, difficulty: input.difficulty, count: input.questionCount, skills, avoid: recent.map((r) => r.text.slice(0, 120)) });
  const out = await completeJson(createAi(auth, 'interview_generate', 'standard'), { system: p.system, messages: [{ role: 'user', content: p.user }], temperature: 0.7, maxTokens: 3500 }, questionsSchema);

  // Questions are de-duplicated and forced to the type/difficulty the student chose; the model only supplies the content.
  const seen = new Set<string>();
  const qs = out.data.questions.filter((q) => { const k = q.text.toLowerCase().slice(0, 60); return !seen.has(k) && seen.add(k); }).slice(0, input.questionCount);
  const session = await InterviewSession.create({ ...ownerFields(auth), role: input.role, type: input.type, difficulty: input.difficulty, questionCount: qs.length, model: out.model });
  try {
    await InterviewQuestion.insertMany(qs.map((q, i) => ({
      ...ownerFields(auth), sessionId: session._id, order: i + 1, text: q.text, topic: q.topic, hint: q.hint, expectedPoints: q.expectedPoints,
      type: input.type === 'mixed' ? q.type : input.type, difficulty: input.difficulty,
    })));
  } catch (err) { await InterviewSession.deleteOne({ _id: session._id }); throw err; }
  const questions = await InterviewQuestion.find({ sessionId: session._id }).sort({ order: 1 });
  return toSessionDto(session, questions);
}

export async function getInterview(auth: A, id: string) {
  const s = await loadOwned(InterviewSession, auth, id);
  const qs = await InterviewQuestion.find({ sessionId: s._id, userId: s.userId }).sort({ order: 1 });
  return toSessionDto(s, qs);
}

export async function listInterviews(auth: A, q: { page: number; limit: number; status?: 'active' | 'completed' }) {
  const filter = owned(auth, q.status ? { status: q.status } : {});
  const [rows, total] = await Promise.all([InterviewSession.find(filter).sort({ createdAt: -1 }).skip(toSkip(q)).limit(q.limit), InterviewSession.countDocuments(filter)]);
  return { items: rows.map((r) => toSessionDto(r)), meta: buildMeta(q.page, q.limit, total) };
}

async function recompute(session: InterviewSessionDoc) {
  const rows = await InterviewQuestion.find({ sessionId: session._id, status: 'answered', score: { $ne: null } }).select('score');
  session.answeredCount = rows.length;
  session.overallScore = rows.length ? Math.round((rows.reduce((a, r) => a + (r.score ?? 0), 0) / rows.length) * 10) : null;
  await session.save();
}

export async function answerQuestion(auth: AuthContext, sessionId: string, questionId: string, rawAnswer: string) {
  const session = await loadOwned(InterviewSession, auth, sessionId);
  if (session.status === 'completed') throw Errors.conflict('This interview is already finished.', 'INTERVIEW_COMPLETED');
  if (!mongoose.isValidObjectId(questionId)) throw Errors.notFound();
  const answer = redactChatMessage(sanitizeText(rawAnswer, AI_LIMITS.answerMaxChars)).text;
  if (answer.length < 3) throw Errors.badRequest('Write an answer before submitting.');

  // Atomic claim: a double-click or two tabs can never get the same question evaluated (and billed) twice.
  const claimed = await InterviewQuestion.findOneAndUpdate(owned(auth, { _id: oid(questionId), sessionId: session._id, status: 'pending' }), { $set: { status: 'answered', answer, answeredAt: new Date() } }, { new: true });
  if (!claimed) {
    const exists = await InterviewQuestion.exists(owned(auth, { _id: oid(questionId), sessionId: session._id }));
    throw exists ? Errors.conflict('This question has already been answered.', 'ALREADY_ANSWERED') : Errors.notFound('Question not found');
  }
  try {
    const p = evaluatePrompt({ role: session.role, difficulty: claimed.difficulty, question: claimed.text, type: claimed.type, expectedPoints: claimed.expectedPoints, answer });
    const out = await completeJson(createAi(auth, 'interview_evaluate', 'heavy'), { system: p.system, messages: [{ role: 'user', content: p.user }], maxTokens: 2500 }, evaluationSchema);
    const e = out.data;
    const evaluation: InterviewEvaluation = {
      score: round1(e.score ?? 0), criteria: { correctness: round1(e.criteria.correctness ?? e.score ?? 0), depth: round1(e.criteria.depth ?? e.score ?? 0), clarity: round1(e.criteria.clarity ?? e.score ?? 0), structure: round1(e.criteria.structure ?? e.score ?? 0) },
      strengths: e.strengths, improvements: e.improvements, improvedAnswer: e.improvedAnswer, followUps: e.followUps,
    };
    claimed.score = evaluation.score; claimed.evaluation = evaluation as any; await claimed.save();
    await recompute(session);
    return { question: toQuestionDto(claimed), session: toSessionDto(session) };
  } catch (err) {
    // Evaluation failed: release the question so the student can resubmit (their text stays in the browser).
    await InterviewQuestion.updateOne({ _id: claimed._id }, { $set: { status: 'pending', answer: null, answeredAt: null, score: null, evaluation: null } });
    throw err;
  }
}

export async function skipQuestion(auth: A, sessionId: string, questionId: string) {
  const session = await loadOwned(InterviewSession, auth, sessionId);
  if (session.status === 'completed') throw Errors.conflict('This interview is already finished.', 'INTERVIEW_COMPLETED');
  if (!mongoose.isValidObjectId(questionId)) throw Errors.notFound();
  const q = await InterviewQuestion.findOneAndUpdate(owned(auth, { _id: oid(questionId), sessionId: session._id, status: 'pending' }), { $set: { status: 'skipped' } }, { new: true });
  if (!q) throw Errors.notFound('Question not found or already handled');
  return { question: toQuestionDto(q), session: toSessionDto(session) };
}

export async function completeInterview(auth: AuthContext, sessionId: string): Promise<InterviewSessionDto> {
  const session = await loadOwned(InterviewSession, auth, sessionId);
  if (session.status === 'completed') return getInterview(auth, sessionId);
  await recompute(session);
  if (session.answeredCount === 0) throw Errors.badRequest('Answer at least one question before finishing the interview.');
  session.status = 'completed'; session.completedAt = new Date();

  // Scores are final and saved regardless; the written summary is best-effort so an AI outage never blocks the results.
  const qs = await InterviewQuestion.find({ sessionId: session._id, userId: session.userId }).sort({ order: 1 });
  try {
    const p = summaryPrompt({ role: session.role, difficulty: session.difficulty, items: qs.filter((q) => q.status === 'answered').map((q) => ({ topic: q.topic, score: q.score ?? null, question: q.text.slice(0, 160), improvements: ((q.evaluation as any)?.improvements ?? []).slice(0, 2) })) });
    const out = await completeJson(createAi(auth, 'interview_summary', 'standard'), { system: p.system, messages: [{ role: 'user', content: p.user }], maxTokens: 1200 }, summarySchema);
    session.summary = out.data as any; session.summaryUnavailable = false;
  } catch { session.summary = null; session.summaryUnavailable = true; }
  await session.save();
  return toSessionDto(session, qs);
}

export async function deleteInterview(auth: A, id: string) {
  const s = await loadOwned(InterviewSession, auth, id);
  await Promise.all([InterviewQuestion.deleteMany({ sessionId: s._id, userId: s.userId }), InterviewSession.deleteOne({ _id: s._id })]);
  return { deleted: true };
}

export async function interviewAnalytics(auth: A): Promise<InterviewAnalytics> {
  const match = { $match: { userId: oid(auth.userId), collegeId: auth.collegeId ? oid(auth.collegeId) : null, status: 'answered', score: { $ne: null } } };
  const group = (field: string) => InterviewQuestion.aggregate([match, { $group: { _id: `$${field}`, avg: { $avg: '$score' }, n: { $sum: 1 } } }, { $sort: { n: -1, _id: 1 } }]);
  const [byTopic, byType, byDifficulty, sessions, answered] = await Promise.all([
    group('topic'), group('type'), group('difficulty'),
    InterviewSession.find(owned(auth, { status: 'completed', overallScore: { $ne: null } })).sort({ completedAt: -1 }).limit(20).select('completedAt overallScore role'),
    InterviewQuestion.aggregate([match, { $group: { _id: null, avg: { $avg: '$score' }, n: { $sum: 1 } } }]),
  ]);
  const shape = (rows: any[], k: string) => rows.map((r) => ({ [k]: r._id as string, average: round1(r.avg), answered: r.n }));
  return {
    sessions: sessions.length, answered: answered[0]?.n ?? 0, averageScore: answered[0] ? round1(answered[0].avg) : null,
    byTopic: shape(byTopic, 'topic').slice(0, 12) as any, byType: shape(byType, 'type') as any, byDifficulty: shape(byDifficulty, 'difficulty') as any,
    trend: sessions.reverse().map((s) => ({ sessionId: String(s._id), at: new Date(s.completedAt ?? Date.now()).toISOString(), role: s.role, score: s.overallScore ?? 0 })),
  };
}
