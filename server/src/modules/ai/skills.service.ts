import mongoose from 'mongoose';
import { CAREER_ROLES, careerRoleLabel, type CareerRoleId, type GapSkill, type LearningGoal, type SkillCategory, type SkillEntry, type SkillGapDto, type SkillProfileDto } from '@campusx/shared';
import { SkillProfile, type SkillProfileDoc } from '../../models';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';
import { latestCompleted } from './analysis.service';
import { owned, ownerFields } from './access';
import { canonicalSkill, isRoleId, roleSkills, skillKeys, slugSkill } from './taxonomy';

type A = Pick<AuthContext, 'userId' | 'collegeId'>;

const toEntry = (s: any): SkillEntry => ({ key: s.key, name: s.name, category: s.category, status: s.status, source: 'self', updatedAt: s.updatedAt ? new Date(s.updatedAt).toISOString() : undefined });
const toGoal = (g: any): LearningGoal => ({ id: String(g._id), title: g.title, skill: g.skill ?? null, status: g.status, dueDate: g.dueDate ? new Date(g.dueDate).toISOString() : null, completedAt: g.completedAt ? new Date(g.completedAt).toISOString() : null, createdAt: new Date(g.createdAt).toISOString() });

export async function getProfileDoc(auth: A): Promise<SkillProfileDoc> {
  const existing = await SkillProfile.findOne(owned(auth));
  if (existing) return existing;
  try { return await SkillProfile.create({ ...ownerFields(auth) }); }
  catch (err: any) { if (err?.code === 11000) return (await SkillProfile.findOne({ userId: ownerFields(auth).userId }))!; throw err; }
}

export const toProfileDto = (p: SkillProfileDoc): SkillProfileDto => ({ targetRole: p.targetRole ?? null, skills: p.skills.map(toEntry), goals: p.goals.map(toGoal) });
export async function getProfile(auth: A) { return toProfileDto(await getProfileDoc(auth)); }

export async function setTargetRole(auth: A, role: CareerRoleId | null) {
  const p = await getProfileDoc(auth); p.targetRole = role as any; await p.save(); return toProfileDto(p);
}

export async function upsertSkill(auth: A, input: { name: string; category?: SkillCategory; status: 'have' | 'learning' }) {
  const c = canonicalSkill(input.name);
  if (!c.key || c.name.length < 2) throw Errors.badRequest('Enter a skill name.');
  const p = await getProfileDoc(auth);
  const cur = p.skills.find((s) => s.key === c.key);
  if (cur) { cur.status = input.status; cur.updatedAt = new Date(); if (input.category) cur.category = input.category; }
  else {
    if (p.skills.length >= 200) throw Errors.conflict('You can track up to 200 skills.', 'SKILL_LIMIT_REACHED');
    p.skills.push({ key: c.key, name: c.name, category: input.category ?? c.category ?? 'technical', status: input.status, updatedAt: new Date() } as any);
  }
  await p.save();
  return toProfileDto(p);
}

export async function removeSkill(auth: A, key: string) {
  const p = await getProfileDoc(auth);
  const before = p.skills.length;
  p.skills = p.skills.filter((s) => s.key !== slugSkill(key)) as any;
  if (p.skills.length === before) throw Errors.notFound('Skill not found');
  await p.save();
  return toProfileDto(p);
}

// --- goals -----------------------------------------------------------------
export async function addGoal(auth: A, input: { title: string; skill?: string | null; dueDate?: Date | null }) {
  const p = await getProfileDoc(auth);
  if (p.goals.length >= 100) throw Errors.conflict('You can keep up to 100 learning goals.', 'GOAL_LIMIT_REACHED');
  p.goals.push({ title: input.title, skill: input.skill ?? null, dueDate: input.dueDate ?? null, status: 'todo' } as any);
  await p.save();
  return toProfileDto(p);
}

export async function updateGoal(auth: A, goalId: string, patch: { title?: string; status?: 'todo' | 'in_progress' | 'done'; dueDate?: Date | null; markSkillAcquired?: boolean }) {
  if (!mongoose.isValidObjectId(goalId)) throw Errors.notFound();
  const p = await getProfileDoc(auth);
  const g = p.goals.id(goalId);
  if (!g) throw Errors.notFound('Goal not found');
  if (patch.title !== undefined) g.title = patch.title;
  if (patch.dueDate !== undefined) g.dueDate = patch.dueDate as any;
  if (patch.status !== undefined && patch.status !== g.status) { g.status = patch.status; g.completedAt = patch.status === 'done' ? new Date() : null; }
  if (patch.status === 'done' && patch.markSkillAcquired && g.skill) {
    const c = canonicalSkill(g.skill);
    const cur = p.skills.find((s) => s.key === c.key);
    if (cur) { cur.status = 'have'; cur.updatedAt = new Date(); } else if (p.skills.length < 200) p.skills.push({ key: c.key, name: c.name, category: c.category ?? 'technical', status: 'have', updatedAt: new Date() } as any);
  }
  await p.save();
  return toProfileDto(p);
}

export async function deleteGoal(auth: A, goalId: string) {
  if (!mongoose.isValidObjectId(goalId)) throw Errors.notFound();
  const p = await getProfileDoc(auth);
  if (!p.goals.id(goalId)) throw Errors.notFound('Goal not found');
  p.goals = p.goals.filter((g) => String(g._id) !== goalId) as any;
  await p.save();
  return toProfileDto(p);
}

// --- gap analysis ----------------------------------------------------------
export function listRoles() {
  return CAREER_ROLES.map((r) => { const s = roleSkills(r.id); return { id: r.id, label: r.label, skillCount: s.length, technical: s.filter((x) => x.category === 'technical').length, soft: s.filter((x) => x.category === 'soft').length }; });
}

const CREDIT = { have: 1, learning: 0.5, missing: 0 } as const;
const pct = (items: GapSkill[]) => { const total = items.reduce((a, s) => a + s.importance, 0); return total ? Math.round((items.reduce((a, s) => a + s.importance * CREDIT[s.status], 0) / total) * 100) : 0; };

/**
 * Compares a role's skill vocabulary with (a) skills the grounded resume analysis found and (b) skills the student
 * reports themselves. Skills credited from the resume were verified against the resume text; self-reported ones are the
 * student's own statement and are labelled as such.
 */
export async function computeGap(auth: A, role: string): Promise<SkillGapDto> {
  if (!isRoleId(role)) throw Errors.badRequest('Choose a valid target role.');
  const [profile, analysis] = await Promise.all([getProfileDoc(auth), latestCompleted(auth)]);
  const fromResume = new Map<string, string>();
  const x: any = analysis?.extracted;
  for (const n of [...(x?.skills?.technical ?? []), ...(x?.skills?.soft ?? [])] as string[]) fromResume.set(canonicalSkill(n).key, n);
  const self = new Map(profile.skills.map((s) => [s.key, s]));

  const skills: GapSkill[] = roleSkills(role).map((s) => {
    const keys = [...skillKeys(s)];
    const haveSelf = keys.some((k) => self.get(k)?.status === 'have');
    const status: GapSkill['status'] = haveSelf || keys.some((k) => fromResume.has(k)) ? 'have' : keys.some((k) => self.get(k)?.status === 'learning') ? 'learning' : 'missing';
    return { name: s.name, category: s.category, importance: s.importance, status, ...(status === 'have' ? { source: haveSelf ? 'self' as const : 'resume' as const } : {}) };
  });
  const roleKeys = new Set(roleSkills(role).flatMap((s) => [...skillKeys(s)]));
  const extra: SkillEntry[] = [
    ...profile.skills.filter((s) => !roleKeys.has(s.key)).map(toEntry),
    ...[...fromResume.entries()].filter(([k]) => !roleKeys.has(k) && !self.has(k)).map(([key, name]) => ({ key, name, category: 'technical' as const, status: 'have' as const, source: 'resume' as const })),
  ];

  const byCategory = (['technical', 'soft'] as const).map((category) => {
    const items = skills.filter((s) => s.category === category);
    return { category, have: items.filter((s) => s.status === 'have').length, learning: items.filter((s) => s.status === 'learning').length, missing: items.filter((s) => s.status === 'missing').length, total: items.length, percent: pct(items) };
  });
  const reason = (s: GapSkill) => (s.status === 'learning' ? 'You are already learning this; keep going and mark it acquired when you are ready.' : s.importance === 3 ? 'Core skill that most employers expect for this role.' : s.importance === 2 ? 'Commonly requested for this role.' : 'Nice to have; a good way to stand out.');
  const priorities = skills.filter((s) => s.status !== 'have').sort((a, b) => b.importance - a.importance || (a.status === 'learning' ? -1 : 1) - (b.status === 'learning' ? -1 : 1) || (a.category === 'technical' ? -1 : 1) - (b.category === 'technical' ? -1 : 1)).slice(0, 8).map((s) => ({ name: s.name, category: s.category, importance: s.importance, reason: reason(s) }));

  return { role, roleLabel: careerRoleLabel(role), coveragePercent: pct(skills), byCategory, skills, priorities, extraSkills: extra.slice(0, 40), basedOn: { resume: !!analysis, selfReported: profile.skills.length > 0 } };
}

export async function gapForProfile(auth: A, roleOverride?: string) {
  const role = roleOverride ?? (await getProfileDoc(auth)).targetRole;
  if (!role) throw Errors.badRequest('Choose a target role first to see your skills gap.', { code: 'TARGET_ROLE_REQUIRED' });
  return computeGap(auth, role);
}
