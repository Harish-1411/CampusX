import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { CAREER_ROLES, type GapSkill, type LearningGoal } from '@campusx/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState, FormError, PageHeader } from '@/components/common';
import { errorMessage } from '@/lib/api';
import { aiApi } from '@/lib/ai';
import { cn, formatDate } from '@/lib/utils';
import { BulletList, Chips, ScoreRing, SectionCard } from '@/features/ai/components';
import { SkillsRadar } from '@/features/ai/LazyCharts';

const STATUS_LABEL = { have: 'I have this', learning: 'Learning', missing: 'Not yet' } as const;
const IMPORTANCE = { 3: 'Core', 2: 'Common', 1: 'Nice to have' } as const;

export default function SkillsPage() {
  const qc = useQueryClient();
  const profile = useQuery({ queryKey: ['ai', 'skill-profile'], queryFn: aiApi.skillProfile });
  const role = profile.data?.targetRole ?? null;
  const gap = useQuery({ queryKey: ['ai', 'gap', role], queryFn: () => aiApi.gap(), enabled: !!role });
  const [skillName, setSkillName] = useState(''); const [skillStatus, setSkillStatus] = useState<'have' | 'learning'>('have');
  const [goalTitle, setGoalTitle] = useState(''); const [goalSkill, setGoalSkill] = useState('');
  const [error, setError] = useState<string | null>(null);

  const refresh = () => { void qc.invalidateQueries({ queryKey: ['ai', 'skill-profile'] }); void qc.invalidateQueries({ queryKey: ['ai', 'gap'] }); void qc.invalidateQueries({ queryKey: ['ai', 'dashboard'] }); };
  const opts = { onSuccess: () => { setError(null); refresh(); }, onError: (e: unknown) => setError(errorMessage(e)) };
  const setRole = useMutation({ mutationFn: (r: string | null) => aiApi.setTargetRole(r), ...opts });
  const saveSkill = useMutation({ mutationFn: (b: { name: string; status: 'have' | 'learning'; category?: 'technical' | 'soft' }) => aiApi.saveSkill(b), ...opts });
  const removeSkill = useMutation({ mutationFn: (key: string) => aiApi.removeSkill(key), ...opts });
  const addGoal = useMutation({ mutationFn: () => aiApi.addGoal({ title: goalTitle.trim(), skill: goalSkill.trim() || null }), onSuccess: () => { setGoalTitle(''); setGoalSkill(''); opts.onSuccess(); }, onError: opts.onError });
  const updateGoal = useMutation({ mutationFn: (v: { id: string; status: LearningGoal['status']; markSkillAcquired?: boolean }) => aiApi.updateGoal(v.id, { status: v.status, markSkillAcquired: v.markSkillAcquired }), ...opts });
  const deleteGoal = useMutation({ mutationFn: (id: string) => aiApi.deleteGoal(id), ...opts });

  const setStatus = (s: GapSkill, status: GapSkill['status']) => {
    if (status === 'missing') removeSkill.mutate(keyOf(s.name)); else saveSkill.mutate({ name: s.name, category: s.category, status });
  };

  if (profile.isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-64" /><Skeleton className="h-64 w-full" /></div>;
  if (profile.isError) return <ErrorState error={profile.error} onRetry={() => profile.refetch()} />;
  const g = gap.data;
  const goals = profile.data?.goals ?? [];

  return (
    <div>
      <PageHeader title="Skills gap dashboard" description="See which skills your target role expects, which you already show, and what to learn next. Update your progress as you learn." />
      <SectionCard title="Target role" description="Your gap is measured against what this role typically requires.">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-60"><label htmlFor="target-role" className="mb-1.5 block text-sm font-medium">I want to become a…</label>
            <Select id="target-role" value={role ?? ''} onChange={(e) => setRole.mutate(e.target.value || null)} disabled={setRole.isPending}>
              <option value="">Choose a role…</option>{CAREER_ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </Select></div>
          {role && <Link to="/app/ai/roadmap" className="text-sm text-primary underline">Turn this into a learning roadmap</Link>}
        </div>
        {error && <FormError message={error} />}
      </SectionCard>

      {!role && <p className="mt-6 rounded-lg border border-dashed p-8 text-center text-muted-foreground">Choose a target role to see your skills gap.</p>}
      {role && gap.isLoading && <Skeleton className="mt-6 h-72 w-full" />}
      {role && gap.isError && <div className="mt-6"><ErrorState error={gap.error} onRetry={() => gap.refetch()} /></div>}

      {g && (
        <div className="mt-6 space-y-6">
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="flex flex-col items-center justify-center gap-3 rounded-lg border bg-card p-6"><ScoreRing value={g.coveragePercent} label={`${g.roleLabel} coverage`} caption="Importance-weighted; skills you are learning count half" />
              <p className="text-center text-xs text-muted-foreground">Based on {[g.basedOn.resume && 'your latest resume analysis', g.basedOn.selfReported && 'skills you reported'].filter(Boolean).join(' and ') || 'nothing yet (upload a resume or add skills)'}.</p></div>
            <SectionCard className="lg:col-span-2" title="Coverage by category">
              <SkillsRadar data={g.byCategory.map((c) => ({ label: c.category === 'technical' ? 'Technical' : 'Soft skills', percent: c.percent }))} />
              <ul className="mt-2 grid gap-2 text-sm sm:grid-cols-2">{g.byCategory.map((c) => <li key={c.category} className="rounded-md bg-secondary p-2.5"><b className="capitalize">{c.category}</b>: {c.have} have · {c.learning} learning · {c.missing} missing ({c.percent}%)</li>)}</ul>
            </SectionCard>
          </div>

          <SectionCard title="Learn next" description="Highest-impact gaps first.">
            {g.priorities.length === 0 ? <p className="text-sm text-muted-foreground">You cover every skill for this role. Keep practising and building projects.</p> : (
              <ol className="space-y-3">{g.priorities.map((p, i) => (
                <li key={p.name} className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground" aria-hidden>{i + 1}</span><div><p className="text-sm font-medium">{p.name} <Badge variant={p.importance === 3 ? 'danger' : p.importance === 2 ? 'warning' : 'muted'} className="ml-1">{IMPORTANCE[p.importance]}</Badge></p><p className="text-sm text-muted-foreground">{p.reason}</p></div></div>
                  <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => saveSkill.mutate({ name: p.name, category: p.category, status: 'learning' })} aria-label={`Start learning ${p.name}`}>Start learning</Button><Button size="sm" variant="ghost" onClick={() => saveSkill.mutate({ name: p.name, category: p.category, status: 'have' })} aria-label={`I already have ${p.name}`}>I have this</Button></div>
                </li>))}</ol>
            )}
          </SectionCard>

          {(['technical', 'soft'] as const).map((cat) => (
            <SectionCard key={cat} title={cat === 'technical' ? 'Technical skills' : 'Soft skills'} description="Update the status as you learn. Skills found in your resume are marked.">
              <div className="overflow-x-auto"><table className="w-full text-left text-sm">
                <caption className="sr-only">{cat} skills for {g.roleLabel}</caption>
                <thead><tr className="border-b text-xs uppercase text-muted-foreground"><th className="py-2 pr-3 font-medium">Skill</th><th className="py-2 pr-3 font-medium">Importance</th><th className="py-2 font-medium">Status</th></tr></thead>
                <tbody>{g.skills.filter((s) => s.category === cat).map((s) => (
                  <tr key={s.name} className="border-b last:border-0">
                    <td className="py-2 pr-3 font-medium">{s.name}{s.source === 'resume' && <span className="ml-2 text-xs font-normal text-muted-foreground">from your resume</span>}</td>
                    <td className="py-2 pr-3 text-muted-foreground">{IMPORTANCE[s.importance]}</td>
                    <td className="py-2"><Select aria-label={`Status of ${s.name}`} className={cn('h-8 w-36 text-[13px]', s.status === 'have' && 'border-green-500', s.status === 'learning' && 'border-amber-500')} value={s.status} disabled={s.source === 'resume'} onChange={(e) => setStatus(s, e.target.value as GapSkill['status'])}>
                      {(['missing', 'learning', 'have'] as const).map((st) => <option key={st} value={st}>{STATUS_LABEL[st]}</option>)}</Select></td>
                  </tr>))}</tbody></table></div>
            </SectionCard>
          ))}
          {g.extraSkills.length > 0 && <SectionCard title="Other skills you have" description="Not part of this role’s checklist, but valuable."><Chips items={g.extraSkills.map((e) => e.name)} /></SectionCard>}
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <SectionCard title="Add a skill" description="Record something you know or are learning that is not on the list.">
          <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (skillName.trim().length >= 2) { saveSkill.mutate({ name: skillName.trim(), status: skillStatus }); setSkillName(''); } }}>
            <Input aria-label="Skill name" placeholder="e.g. Kubernetes" value={skillName} onChange={(e) => setSkillName(e.target.value)} maxLength={60} className="min-w-40 flex-1" />
            <Select aria-label="Skill status" value={skillStatus} onChange={(e) => setSkillStatus(e.target.value as 'have' | 'learning')} className="w-36"><option value="have">I have this</option><option value="learning">Learning</option></Select>
            <Button type="submit" disabled={skillName.trim().length < 2 || saveSkill.isPending}><Plus className="mr-1 h-4 w-4" aria-hidden />Add</Button>
          </form>
          <ul className="mt-4 space-y-1.5 text-sm">{profile.data?.skills.map((s) => (
            <li key={s.key} className="flex items-center justify-between gap-2"><span>{s.name} <Badge variant={s.status === 'have' ? 'success' : 'warning'} className="ml-1">{STATUS_LABEL[s.status]}</Badge></span><button className="text-muted-foreground hover:text-destructive" aria-label={`Remove ${s.name}`} onClick={() => removeSkill.mutate(s.key)}><Trash2 className="h-4 w-4" /></button></li>))}
            {profile.data?.skills.length === 0 && <li className="text-muted-foreground">You have not added any skills yet.</li>}</ul>
        </SectionCard>

        <SectionCard title="Learning goals" description={`${goals.filter((x) => x.status === 'done').length} of ${goals.length} completed`}>
          <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (goalTitle.trim().length >= 3) addGoal.mutate(); }}>
            <Input aria-label="Learning goal" placeholder="e.g. Finish a Docker tutorial" value={goalTitle} onChange={(e) => setGoalTitle(e.target.value)} maxLength={140} className="min-w-40 flex-[2]" />
            <Input aria-label="Related skill (optional)" placeholder="Skill (optional)" value={goalSkill} onChange={(e) => setGoalSkill(e.target.value)} maxLength={60} className="min-w-28 flex-1" />
            <Button type="submit" disabled={goalTitle.trim().length < 3 || addGoal.isPending}><Plus className="mr-1 h-4 w-4" aria-hidden />Add goal</Button>
          </form>
          <ul className="mt-4 space-y-2">{goals.map((x) => (
            <li key={x.id} className="rounded-md border p-2.5 text-sm">
              <div className="flex items-start justify-between gap-2"><p className={cn('font-medium', x.status === 'done' && 'text-muted-foreground line-through')}>{x.title}</p><button className="text-muted-foreground hover:text-destructive" aria-label={`Delete goal ${x.title}`} onClick={() => deleteGoal.mutate(x.id)}><Trash2 className="h-4 w-4" /></button></div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <Select aria-label={`Status of goal ${x.title}`} className="h-8 w-36 text-[13px]" value={x.status} onChange={(e) => updateGoal.mutate({ id: x.id, status: e.target.value as LearningGoal['status'], markSkillAcquired: e.target.value === 'done' && !!x.skill })}><option value="todo">To do</option><option value="in_progress">In progress</option><option value="done">Done</option></Select>
                {x.skill && <Badge variant="muted">{x.skill}</Badge>}{x.completedAt && <span className="text-xs text-muted-foreground">Completed {formatDate(x.completedAt)}</span>}
              </div>
              {x.status !== 'done' && x.skill && <p className="mt-1 text-xs text-muted-foreground">Marking this done also marks “{x.skill}” as a skill you have.</p>}
            </li>))}
            {goals.length === 0 && <li><BulletList items={[]} empty="No goals yet. Add one above." /></li>}</ul>
        </SectionCard>
      </div>
    </div>
  );
}

const keyOf = (name: string) => name.toLowerCase().trim().replace(/\s+/g, ' ').replace(/[^a-z0-9+#. -]/g, '').replace(/ /g, '-').slice(0, 60);
