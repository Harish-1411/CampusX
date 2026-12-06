import mongoose from 'mongoose';
import { careerRoleLabel, type HistoryEvent, type RoadmapDto } from '@campusx/shared';
import { CareerRoadmap, InterviewSession, ResumeAnalysis, type CareerRoadmapDoc } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { buildMeta } from '../../utils/response';
import { owned, ownerFields } from './access';
import { createAi } from './guard';
import { completeJson } from './json';
import { roadmapPrompt } from './prompts';
import { roadmapSchema } from './schemas';
import { computeGap, getProfileDoc } from './skills.service';
import { latestCompleted } from './analysis.service';
import { isRoleId } from './taxonomy';

type A = Pick<AuthContext, 'userId' | 'collegeId'>;
const MAX_HISTORY = 200;

export function toRoadmapDto(r: CareerRoadmapDoc | any): RoadmapDto {
  const weeks = (r.weeks ?? []).map((w: any) => ({
    week: w.week, title: w.title, focus: w.focus ?? '',
    goals: (w.goals ?? []).map((g: any) => ({ id: String(g._id), title: g.title, description: g.description ?? '', skill: g.skill ?? null, type: g.type, estimatedHours: g.estimatedHours, done: !!g.done, doneAt: g.doneAt ? new Date(g.doneAt).toISOString() : null })),
  }));
  const goals = weeks.flatMap((w: any) => w.goals);
  const done = goals.filter((g: any) => g.done);
  const current = weeks.find((w: any) => w.goals.some((g: any) => !g.done)) ?? weeks[weeks.length - 1];
  return {
    id: String(r._id), targetRole: r.targetRole, goalStatement: r.goalStatement ?? null, durationWeeks: r.durationWeeks, hoursPerWeek: r.hoursPerWeek, status: r.status, summary: r.summary ?? '', weeks,
    startedAt: new Date(r.startedAt).toISOString(), currentWeek: current?.week ?? 1,
    progress: { totalGoals: goals.length, doneGoals: done.length, percent: goals.length ? Math.round((done.length / goals.length) * 100) : 0, hoursDone: Math.round(done.reduce((a: number, g: any) => a + g.estimatedHours, 0) * 10) / 10, hoursTotal: Math.round(goals.reduce((a: number, g: any) => a + g.estimatedHours, 0) * 10) / 10 },
  };
}

const addHistory = (r: CareerRoadmapDoc, type: string, message: string) => { r.history.push({ at: new Date(), type, message: message.slice(0, 300) } as any); if (r.history.length > MAX_HISTORY) r.history.splice(0, r.history.length - MAX_HISTORY); };

export async function generateRoadmap(auth: AuthContext, input: { targetRole: string; goalStatement?: string | null; durationWeeks: number; hoursPerWeek: number }): Promise<RoadmapDto> {
  if (!isRoleId(input.targetRole)) throw Errors.badRequest('Choose a valid target role.');
  const gap = await computeGap(auth, input.targetRole);
  const [analysis] = await Promise.all([latestCompleted(auth)]);
  const p = roadmapPrompt({
    role: input.targetRole, weeks: input.durationWeeks, hoursPerWeek: input.hoursPerWeek, goal: input.goalStatement ?? null,
    have: gap.skills.filter((s) => s.status === 'have').map((s) => s.name), learning: gap.skills.filter((s) => s.status === 'learning').map((s) => s.name),
    missing: gap.skills.filter((s) => s.status === 'missing').sort((a, b) => b.importance - a.importance).map((s) => ({ name: s.name, importance: s.importance })), hasResume: !!analysis,
  });
  const out = await completeJson(createAi(auth, 'roadmap', 'heavy'), { system: p.system, messages: [{ role: 'user', content: p.user }], temperature: 0.4 }, roadmapSchema);

  // Renumber 1..n and cap to the requested length; drop empty weeks. Never trust the model's numbering.
  const weeks = out.data.weeks.filter((w) => w.goals.length).slice(0, input.durationWeeks).map((w, i) => ({ ...w, week: i + 1, goals: w.goals.slice(0, 6) }));
  if (!weeks.length) throw Errors.badRequest('The AI did not produce a usable roadmap. Please try again.');

  await CareerRoadmap.updateMany(owned(auth, { status: 'active' }), { $set: { status: 'archived' }, $push: { history: { at: new Date(), type: 'roadmap_archived', message: 'Replaced by a new roadmap.' } } });
  try {
    const doc = await CareerRoadmap.create({
      ...ownerFields(auth), targetRole: input.targetRole, goalStatement: input.goalStatement ?? null, durationWeeks: weeks.length, hoursPerWeek: input.hoursPerWeek,
      summary: out.data.summary, weeks, model: out.model, history: [{ at: new Date(), type: 'roadmap_created', message: `Created a ${weeks.length}-week roadmap for ${careerRoleLabel(input.targetRole)}.` }],
    });
    const profile = await getProfileDoc(auth); profile.targetRole = input.targetRole as any; await profile.save();
    return toRoadmapDto(doc);
  } catch (err: any) {
    if (err?.code === 11000) throw Errors.conflict('A roadmap is already being created. Please wait a moment.', 'ROADMAP_IN_PROGRESS');
    throw err;
  }
}

export async function getActiveRoadmap(auth: A): Promise<RoadmapDto | null> {
  const doc = await CareerRoadmap.findOne(owned(auth, { status: { $in: ['active', 'completed'] } })).sort({ createdAt: -1 });
  return doc ? toRoadmapDto(doc) : null;
}

export async function setGoalDone(auth: A, goalId: string, done: boolean): Promise<RoadmapDto> {
  if (!mongoose.isValidObjectId(goalId)) throw Errors.notFound();
  const doc = await CareerRoadmap.findOne(owned(auth, { 'weeks.goals._id': new mongoose.Types.ObjectId(goalId), status: { $in: ['active', 'completed'] } }));
  if (!doc) throw Errors.notFound('Goal not found');
  let goal: any;
  for (const w of doc.weeks) { const g = (w.goals as any).id(goalId); if (g) { goal = g; break; } }
  if (!goal) throw Errors.notFound('Goal not found');
  if (goal.done !== done) {
    goal.done = done; goal.doneAt = done ? new Date() : null;
    addHistory(doc, done ? 'goal_completed' : 'goal_reopened', `${done ? 'Completed' : 'Reopened'}: ${goal.title}`);
  }
  const all = doc.weeks.flatMap((w) => w.goals as any[]);
  const allDone = all.length > 0 && all.every((g) => g.done);
  if (allDone && doc.status === 'active') { doc.status = 'completed'; doc.completedAt = new Date(); addHistory(doc, 'roadmap_completed', 'Completed every goal in the roadmap.'); }
  else if (!allDone && doc.status === 'completed') { doc.status = 'active'; doc.completedAt = null; }
  await doc.save();
  return toRoadmapDto(doc);
}

export async function deleteRoadmap(auth: A, id: string) {
  if (!mongoose.isValidObjectId(id)) throw Errors.notFound();
  const r = await CareerRoadmap.findOneAndDelete(owned(auth, { _id: new mongoose.Types.ObjectId(id) }));
  if (!r) throw Errors.notFound();
  return { deleted: true };
}

/** One merged timeline: roadmap milestones, finished resume analyses and completed mock interviews. */
export async function careerHistory(auth: A, q: { page: number; limit: number }) {
  const [roadmaps, analyses, sessions] = await Promise.all([
    CareerRoadmap.find(owned(auth)).select('history targetRole status startedAt durationWeeks hoursPerWeek weeks').sort({ createdAt: -1 }).limit(20),
    ResumeAnalysis.find(owned(auth, { status: 'completed' })).select('completedAt atsScore completenessScore targetRole').sort({ completedAt: -1 }).limit(50),
    InterviewSession.find(owned(auth, { status: 'completed' })).select('completedAt overallScore role type').sort({ completedAt: -1 }).limit(50),
  ]);
  const events: HistoryEvent[] = [
    ...roadmaps.flatMap((r) => r.history.map((h) => ({ id: String(h._id), at: new Date(h.at).toISOString(), type: h.type, message: h.message }))),
    ...analyses.map((a) => ({ id: `a-${a._id}`, at: new Date(a.completedAt ?? Date.now()).toISOString(), type: 'resume_analyzed', message: `Resume analysis finished: completeness ${a.completenessScore ?? '–'}/100, ATS estimate ${a.atsScore ?? '–'}/100.` })),
    ...sessions.map((s) => ({ id: `i-${s._id}`, at: new Date(s.completedAt ?? Date.now()).toISOString(), type: 'interview_completed', message: `Completed a ${s.type} mock interview for ${careerRoleLabel(s.role)}: ${s.overallScore ?? '–'}/100.` })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const start = (q.page - 1) * q.limit;
  return {
    items: events.slice(start, start + q.limit), meta: buildMeta(q.page, q.limit, events.length),
    roadmaps: roadmaps.map((r) => ({ id: String(r._id), targetRole: r.targetRole, status: r.status, startedAt: new Date(r.startedAt).toISOString(), progress: toRoadmapDto(r).progress })),
  };
}

