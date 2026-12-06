import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock } from 'lucide-react';
import { CAREER_ROLES, careerRoleLabel, type RoadmapDto } from '@campusx/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ConfirmDialog, EmptyState, ErrorState, Field, FormError, PageHeader, Pagination } from '@/components/common';
import { errorMessage } from '@/lib/api';
import { aiApi } from '@/lib/ai';
import { cn, formatDate, titleCase } from '@/lib/utils';
import { AiConfigBanner, ScoreBar, SectionCard, useAiStatus } from '@/features/ai/components';
import { TrendChart } from '@/features/ai/LazyCharts';

const TYPE_TONE: Record<string, 'default' | 'muted' | 'success' | 'warning'> = { learn: 'default', practice: 'muted', project: 'success', interview: 'warning', resume: 'muted' };

export default function RoadmapPage() {
  const qc = useQueryClient();
  const status = useAiStatus();
  const aiReady = status.data?.configured !== false;
  const roadmap = useQuery({ queryKey: ['ai', 'roadmap'], queryFn: aiApi.roadmap });
  const profile = useQuery({ queryKey: ['ai', 'skill-profile'], queryFn: aiApi.skillProfile });
  const dash = useQuery({ queryKey: ['ai', 'dashboard'], queryFn: aiApi.dashboard });
  const [histPage, setHistPage] = useState(1);
  const history = useQuery({ queryKey: ['ai', 'career-history', histPage], queryFn: () => aiApi.careerHistory({ page: histPage, limit: 8 }) });
  const [form, setForm] = useState({ targetRole: '', goalStatement: '', durationWeeks: 8, hoursPerWeek: 8 });
  const [creating, setCreating] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  useEffect(() => { if (!form.targetRole && profile.data?.targetRole) setForm((f) => ({ ...f, targetRole: profile.data!.targetRole! })); }, [profile.data, form.targetRole]);

  const generate = useMutation({
    mutationFn: () => aiApi.generateRoadmap({ targetRole: form.targetRole, goalStatement: form.goalStatement.trim() || null, durationWeeks: form.durationWeeks, hoursPerWeek: form.hoursPerWeek }),
    onSuccess: (r) => { qc.setQueryData(['ai', 'roadmap'], r); setCreating(false); setConfirmNew(false); void qc.invalidateQueries({ queryKey: ['ai'] }); },
  });
  const toggle = useMutation({
    mutationFn: (v: { id: string; done: boolean }) => aiApi.setRoadmapGoal(v.id, v.done),
    onSuccess: (r) => { qc.setQueryData(['ai', 'roadmap'], r); void qc.invalidateQueries({ queryKey: ['ai', 'career-history'] }); void qc.invalidateQueries({ queryKey: ['ai', 'dashboard'] }); },
  });

  const r = roadmap.data;
  const showForm = !roadmap.isLoading && (!r || creating);
  const d = dash.data;

  return (
    <div>
      <PageHeader title="Career roadmap" description="A personalised week-by-week plan built from your skills gap. Tick goals off as you finish them; your progress is saved."
        actions={r && !creating ? <Button variant="outline" onClick={() => setCreating(true)}>Create a new roadmap</Button> : undefined} />
      <AiConfigBanner status={status.data} />
      {roadmap.isLoading && <div className="space-y-4"><Skeleton className="h-32 w-full" /><Skeleton className="h-64 w-full" /></div>}
      {roadmap.isError && <ErrorState error={roadmap.error} onRetry={() => roadmap.refetch()} />}

      {showForm && (
        <SectionCard title={r ? 'Create a new roadmap' : 'Build your roadmap'} description={r ? 'Your current roadmap will be archived and kept in your history.' : 'Tell us where you are headed and how much time you have.'}>
          <form className="grid gap-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (form.targetRole) { if (r) setConfirmNew(true); else generate.mutate(); } }}>
            <Field label="Target role" htmlFor="rm-role"><Select id="rm-role" value={form.targetRole} onChange={(e) => setForm({ ...form, targetRole: e.target.value })}><option value="">Choose a role…</option>{CAREER_ROLES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Select></Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Length" htmlFor="rm-weeks"><Select id="rm-weeks" value={form.durationWeeks} onChange={(e) => setForm({ ...form, durationWeeks: Number(e.target.value) })}>{[2, 4, 6, 8, 12, 16].map((n) => <option key={n} value={n}>{n} weeks</option>)}</Select></Field>
              <Field label="Time per week" htmlFor="rm-hours"><Select id="rm-hours" value={form.hoursPerWeek} onChange={(e) => setForm({ ...form, hoursPerWeek: Number(e.target.value) })}>{[2, 4, 6, 8, 10, 15, 20].map((n) => <option key={n} value={n}>{n} hours</option>)}</Select></Field>
            </div>
            <div className="md:col-span-2"><Field label="Your goal (optional)" htmlFor="rm-goal" hint="For example: land a frontend internship by March."><Textarea id="rm-goal" rows={2} maxLength={400} value={form.goalStatement} onChange={(e) => setForm({ ...form, goalStatement: e.target.value })} /></Field></div>
            <div className="flex gap-2 md:col-span-2"><Button type="submit" loading={generate.isPending} disabled={!form.targetRole || !aiReady}>{generate.isPending ? 'Building your roadmap…' : 'Generate roadmap'}</Button>{creating && <Button type="button" variant="outline" onClick={() => setCreating(false)}>Cancel</Button>}</div>
            {generate.isError && <div className="md:col-span-2"><FormError message={errorMessage(generate.error)} /></div>}
            <p className="text-xs text-muted-foreground md:col-span-2">The plan uses your skills gap ({profile.data?.skills.length ?? 0} skills tracked{d?.resume.hasResume ? ', plus your latest resume analysis' : ''}). Generating takes up to a minute.</p>
          </form>
        </SectionCard>
      )}

      {r && !creating && <RoadmapView r={r} onToggle={(id, done) => toggle.mutate({ id, done })} busyId={toggle.isPending ? toggle.variables?.id : undefined} error={toggle.isError ? errorMessage(toggle.error) : null} />}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <SectionCard title="Your progress" description="Everything is saved to your account.">
          {dash.isLoading && <Skeleton className="h-32 w-full" />}
          {d && (<div className="space-y-4">
            <ScoreBar label="Skill completion (roadmap goals)" value={r?.progress.percent ?? 0} hint={r ? `${r.progress.doneGoals} of ${r.progress.totalGoals} goals · ${r.progress.hoursDone} of ${r.progress.hoursTotal} hours` : 'Create a roadmap to track this.'} />
            <ScoreBar label="Interview readiness" value={d.interview.readinessPercent ?? 0} hint={d.interview.readinessPercent == null ? 'Complete a mock interview to measure this.' : `Average of your recent interviews (${d.interview.completed} completed).`} />
            <ScoreBar label="Resume improvement (ATS estimate)" value={d.resume.atsScore ?? 0} hint={d.resume.atsScore == null ? 'Analyze a resume to measure this.' : `${d.resume.trend.length} analys${d.resume.trend.length === 1 ? 'is' : 'es'} so far.`} />
            {d.resume.trend.length > 1 && <TrendChart data={d.resume.trend.map((t) => ({ label: new Date(t.at).toLocaleDateString(), completeness: t.completeness, ats: t.ats }))} />}
          </div>)}
        </SectionCard>
        <SectionCard title="Recommended next actions">
          {d && d.nextActions.length === 0 && <EmptyState title="You are all caught up" description="Keep practising and updating your resume." />}
          <ul className="space-y-3">{d?.nextActions.map((a) => <li key={a.id}><Link to={a.to} className="block rounded-md border p-3 hover:bg-secondary"><span className="flex items-center gap-2 text-sm font-medium">{a.title}<Badge variant={a.priority === 'high' ? 'danger' : a.priority === 'medium' ? 'warning' : 'muted'}>{a.priority}</Badge></span><span className="text-sm text-muted-foreground">{a.description}</span></Link></li>)}</ul>
        </SectionCard>
      </div>

      <SectionCard className="mt-6" title="Career development history" description="Milestones from your roadmaps, resume analyses and interviews.">
        {history.isLoading && <Skeleton className="h-24 w-full" />}
        {history.isError && <ErrorState error={history.error} onRetry={() => history.refetch()} />}
        {history.data && history.data.data.length === 0 && <EmptyState title="No history yet" description="Your milestones will appear here as you make progress." />}
        <ol className="space-y-3 border-l pl-4">{history.data?.data.map((e) => <li key={e.id} className="relative text-sm"><span className="absolute -left-[1.4rem] top-1.5 h-2 w-2 rounded-full bg-primary" aria-hidden /><span className="block">{e.message}</span><span className="text-xs text-muted-foreground">{formatDate(e.at)}</span></li>)}</ol>
        <Pagination meta={history.data?.meta} onPage={setHistPage} />
        {history.data && history.data.roadmaps.length > 1 && <div className="mt-4"><h3 className="mb-1 text-sm font-semibold">Past roadmaps</h3><ul className="space-y-1 text-sm text-muted-foreground">{history.data.roadmaps.map((x) => <li key={x.id}>{careerRoleLabel(x.targetRole)} · started {formatDate(x.startedAt)} · {x.progress.percent}% done · {titleCase(x.status)}</li>)}</ul></div>}
      </SectionCard>
      <ConfirmDialog open={confirmNew} onOpenChange={setConfirmNew} title="Replace your current roadmap?" description="Your current roadmap and its progress stay in your history, but the new one becomes your active plan." confirmLabel="Create new roadmap" loading={generate.isPending} onConfirm={() => generate.mutate()} />
    </div>
  );
}

function RoadmapView({ r, onToggle, busyId, error }: { r: RoadmapDto; onToggle: (id: string, done: boolean) => void; busyId?: string; error: string | null }) {
  return (
    <div className="space-y-4">
      <div className="rounded-lg border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-display text-lg font-semibold">{careerRoleLabel(r.targetRole)} · {r.durationWeeks} weeks · {r.hoursPerWeek} h/week</h2>{r.goalStatement && <p className="text-sm text-muted-foreground">Goal: {r.goalStatement}</p>}</div>{r.status === 'completed' && <Badge variant="success">Completed</Badge>}</div>
        <p className="mt-2 text-sm">{r.summary}</p>
        <div className="mt-4"><ScoreBar label="Overall progress" value={r.progress.percent} hint={`${r.progress.doneGoals} of ${r.progress.totalGoals} goals · ${r.progress.hoursDone} of ${r.progress.hoursTotal} estimated hours`} /></div>
      </div>
      {error && <FormError message={error} />}
      {r.weeks.map((w) => {
        const done = w.goals.filter((g) => g.done).length; const current = w.week === r.currentWeek && r.status === 'active';
        return (
          <section key={w.week} aria-labelledby={`week-${w.week}`} className={cn('rounded-lg border bg-card', current && 'border-primary ring-1 ring-primary')}>
            <header className="flex flex-wrap items-center justify-between gap-2 p-4 pb-2"><div><h3 id={`week-${w.week}`} className="font-display font-semibold">Week {w.week}: {w.title}</h3><p className="text-sm text-muted-foreground">{w.focus}</p></div><div className="flex items-center gap-2">{current && <Badge>This week</Badge>}<span className="text-sm tabular-nums text-muted-foreground">{done}/{w.goals.length} done</span></div></header>
            <ul className="divide-y px-4 pb-2">{w.goals.map((g) => (
              <li key={g.id} className="flex gap-3 py-3">
                <input type="checkbox" id={`goal-${g.id}`} className="mt-1 h-4 w-4 shrink-0 accent-primary" checked={g.done} disabled={busyId === g.id} onChange={(e) => onToggle(g.id, e.target.checked)} />
                <label htmlFor={`goal-${g.id}`} className="min-w-0 flex-1 cursor-pointer">
                  <span className={cn('block text-sm font-medium', g.done && 'text-muted-foreground line-through')}>{g.title}</span>
                  {g.description && <span className="block text-sm text-muted-foreground">{g.description}</span>}
                  <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><Badge variant={TYPE_TONE[g.type] ?? 'muted'}>{titleCase(g.type)}</Badge>{g.skill && <span>{g.skill}</span>}<span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" aria-hidden />~{g.estimatedHours} h</span>{g.doneAt && <span className="inline-flex items-center gap-1 text-green-700"><CheckCircle2 className="h-3 w-3" aria-hidden />Done {formatDate(g.doneAt)}</span>}</span>
                </label>
              </li>))}</ul>
          </section>
        );
      })}
    </div>
  );
}
