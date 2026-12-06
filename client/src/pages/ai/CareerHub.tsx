import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, MessageSquare } from 'lucide-react';
import { careerRoleLabel } from '@campusx/shared';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, PageHeader } from '@/components/common';
import { useAuth } from '@/features/auth/AuthContext';
import { aiApi } from '@/lib/ai';
import { formatDate } from '@/lib/utils';
import { AiConfigBanner, Chips, PrivacyNote, ScoreBar, ScoreRing, SectionCard, useAiStatus } from '@/features/ai/components';
import { SkillsRadar, TrendChart } from '@/features/ai/LazyCharts';

export default function CareerHub() {
  const { user } = useAuth();
  const status = useAiStatus();
  const q = useQuery({ queryKey: ['ai', 'dashboard'], queryFn: aiApi.dashboard });
  if (q.isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-72" /><div className="grid gap-4 md:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-40" />)}</div><Skeleton className="h-64 w-full" /></div>;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const first = user?.name.split(' ')[0] ?? 'there';

  return (
    <div>
      <PageHeader title={`Career hub — hi ${first}`} description="Your resume, skills, interview practice and learning plan in one place. Every number here comes from your own saved progress." />
      <AiConfigBanner status={status.data} />

      <section aria-label="Next actions" className="mb-6">
        <h2 className="mb-3 font-display text-base font-semibold">Recommended next actions</h2>
        {d.nextActions.length === 0 ? <p className="rounded-lg border p-4 text-sm text-muted-foreground">You are all caught up. Keep practising and keep your resume current.</p> : (
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{d.nextActions.map((a) => (
            <li key={a.id}><Link to={a.to} className="group flex h-full items-start justify-between gap-3 rounded-lg border bg-card p-4 hover:border-primary">
              <span><span className="flex items-center gap-2 text-sm font-semibold">{a.title}<Badge variant={a.priority === 'high' ? 'danger' : a.priority === 'medium' ? 'warning' : 'muted'}>{a.priority}</Badge></span><span className="mt-1 block text-sm text-muted-foreground">{a.description}</span></span>
              <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden /></Link></li>))}</ul>
        )}
      </section>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="flex flex-col items-center rounded-lg border bg-card p-5"><ScoreRing value={d.readiness.score} label="Career readiness" caption={d.readiness.basedOn.length ? `Based on ${d.readiness.basedOn.length} of 4 signals` : 'Complete the steps above to unlock'} />
          {d.readiness.basedOn.length > 0 && <ul className="mt-3 w-full space-y-1 text-xs text-muted-foreground">{d.readiness.basedOn.map((c) => <li key={c.key} className="flex justify-between"><span>{c.label} ({c.weight}%)</span><span className="tabular-nums">{c.value}</span></li>)}</ul>}</div>
        <div className="flex flex-col items-center rounded-lg border bg-card p-5"><ScoreRing value={d.resume.completenessScore} label="Resume score" caption={d.resume.analyzedAt ? `Analyzed ${formatDate(d.resume.analyzedAt)}` : 'No analysis yet'} />{d.resume.latestAnalysisId && <Link className="mt-2 text-sm text-primary underline" to={`/app/ai/resumes/analyses/${d.resume.latestAnalysisId}`}>View analysis</Link>}</div>
        <div className="flex flex-col items-center rounded-lg border bg-card p-5"><ScoreRing value={d.resume.atsScore} label="ATS estimate" caption="An estimate, not a guarantee" />{d.resume.targetRole && <p className="mt-2 text-xs text-muted-foreground">For {careerRoleLabel(d.resume.targetRole)}</p>}</div>
        <div className="flex flex-col items-center rounded-lg border bg-card p-5"><ScoreRing value={d.interview.readinessPercent} label="Interview practice" caption={d.interview.completed ? `${d.interview.completed} interview${d.interview.completed === 1 ? '' : 's'} completed` : 'No interviews yet'} /><Link className="mt-2 text-sm text-primary underline" to="/app/ai/interviews">Practise</Link></div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <SectionCard title="Resume progress" description="Scores across your analyses, oldest to newest.">
          {d.resume.trend.length === 0 ? <EmptyState title="No analyses yet" description="Upload and analyze a resume to start tracking progress." /> : <TrendChart data={d.resume.trend.map((t) => ({ label: new Date(t.at).toLocaleDateString(), completeness: t.completeness, ats: t.ats }))} />}
        </SectionCard>
        <SectionCard title="Skills coverage" description={d.skills.targetRole ? `Against ${careerRoleLabel(d.skills.targetRole)}: ${d.skills.coveragePercent}% overall` : 'Choose a target role to measure your skills gap.'}>
          {d.skills.byCategory.length === 0 ? <EmptyState title="No target role yet" action={<Link className="text-sm text-primary underline" to="/app/ai/skills">Choose your target role</Link>} /> : <SkillsRadar data={d.skills.byCategory.map((c) => ({ label: c.category === 'technical' ? 'Technical' : 'Soft skills', percent: c.percent }))} />}
        </SectionCard>
        <SectionCard title="Skills identified" description="Found in your resume or added by you."><Chips items={d.skills.identified} variant="good" empty="No skills yet. Analyze a resume or add skills." /></SectionCard>
        <SectionCard title="Skills to improve" description="Highest-impact gaps for your target role." actions={<Link className="text-sm text-primary underline" to="/app/ai/skills">Open skills gap</Link>}>
          <Chips items={d.skills.toImprove.map((s) => s.name)} variant="warn" empty={d.skills.targetRole ? 'No gaps. Nice work!' : 'Choose a target role to see skills to improve.'} /></SectionCard>
        <SectionCard title="Active learning goals" actions={<Link className="text-sm text-primary underline" to="/app/ai/roadmap">Open roadmap</Link>}>
          {d.goals.roadmapPercent != null && <div className="mb-3"><ScoreBar label="Roadmap progress" value={d.goals.roadmapPercent} neutral /></div>}
          {d.goals.active.length === 0 ? <p className="text-sm text-muted-foreground">No active goals. Create a roadmap or add a learning goal.</p> : <ul className="space-y-1.5 text-sm">{d.goals.active.map((g) => <li key={g.id} className="flex items-center gap-2"><Badge variant="muted">{g.source === 'roadmap' ? `Week ${g.week}` : 'Goal'}</Badge>{g.title}</li>)}</ul>}
        </SectionCard>
        <SectionCard title="Recent AI conversations" actions={<Link className="text-sm text-primary underline" to="/app/ai/assistant">Open assistant</Link>}>
          {d.recentConversations.length === 0 ? <p className="text-sm text-muted-foreground">No conversations yet. Ask the assistant anything about your career.</p> : <ul className="space-y-1.5 text-sm">{d.recentConversations.map((c) => <li key={c.id}><Link to={`/app/ai/assistant/${c.id}`} className="flex items-center gap-2 hover:text-primary"><MessageSquare className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /><span className="truncate">{c.title}</span><span className="ml-auto shrink-0 text-xs text-muted-foreground">{formatDate(c.lastMessageAt)}</span></Link></li>)}</ul>}
        </SectionCard>
        <SectionCard className="lg:col-span-2" title="Recent resume analyses">
          {d.recentAnalyses.length === 0 ? <p className="text-sm text-muted-foreground">No analyses yet.</p> : <ul className="divide-y">{d.recentAnalyses.map((a) => <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><Link className="text-primary underline" to={`/app/ai/resumes/analyses/${a.id}`}>{a.resumeName}</Link><span className="text-muted-foreground">{formatDate(a.createdAt)}</span><span>Completeness <b>{a.completenessScore ?? '–'}</b> · ATS <b>{a.atsScore ?? '–'}</b></span></li>)}</ul>}
        </SectionCard>
      </div>
      <div className="mt-6"><PrivacyNote /></div>
    </div>
  );
}
