import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { CAREER_ROLES, DIFFICULTIES, INTERVIEW_TYPES, careerRoleLabel, type InterviewSessionDto } from '@campusx/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ConfirmDialog, EmptyState, ErrorState, Field, FormError, PageHeader, Pagination, StatCard } from '@/components/common';
import { errorMessage } from '@/lib/api';
import { aiApi } from '@/lib/ai';
import { formatDate, titleCase } from '@/lib/utils';
import { AiConfigBanner, SectionCard, useAiStatus } from '@/features/ai/components';
import { SessionTrend, TopicBars } from '@/features/ai/LazyCharts';

const TYPE_HELP: Record<string, string> = { technical: 'Concepts and how things work', hr: 'Behavioural and motivation questions', scenario: 'Situational problem solving', coding: 'Concrete coding problems', mixed: 'A bit of everything' };

export default function InterviewsPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const status = useAiStatus();
  const profile = useQuery({ queryKey: ['ai', 'skill-profile'], queryFn: aiApi.skillProfile });
  const [role, setRole] = useState(''); const [type, setType] = useState('technical'); const [difficulty, setDifficulty] = useState('intermediate'); const [count, setCount] = useState(5);
  const [page, setPage] = useState(1);
  const [toDelete, setToDelete] = useState<InterviewSessionDto | null>(null);
  useEffect(() => { if (!role && profile.data?.targetRole) setRole(profile.data.targetRole); }, [profile.data, role]);

  const sessions = useQuery({ queryKey: ['ai', 'interviews', page], queryFn: () => aiApi.interviews({ page, limit: 8 }) });
  const analytics = useQuery({ queryKey: ['ai', 'interview-analytics'], queryFn: aiApi.interviewAnalytics });
  const start = useMutation({ mutationFn: () => aiApi.startInterview({ role, type, difficulty, questionCount: count }), onSuccess: (s) => { void qc.invalidateQueries({ queryKey: ['ai', 'interviews'] }); navigate(`/app/ai/interviews/${s.id}`); } });
  const del = useMutation({ mutationFn: (id: string) => aiApi.deleteInterview(id), onSuccess: () => { setToDelete(null); void qc.invalidateQueries({ queryKey: ['ai'] }); } });
  const a = analytics.data;
  const aiReady = status.data?.configured !== false;

  return (
    <div>
      <PageHeader title="Interview preparation" description="Practise with AI-generated questions for your target role and get specific feedback on every answer." />
      <AiConfigBanner status={status.data} />
      <div className="grid gap-6 lg:grid-cols-5">
        <SectionCard className="lg:col-span-2" title="Start a mock interview" description="Questions are written fresh for you each time.">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (role) start.mutate(); }}>
            <Field label="Role" htmlFor="iv-role"><Select id="iv-role" value={role} onChange={(e) => setRole(e.target.value)}><option value="">Choose a role…</option>{CAREER_ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</Select></Field>
            <Field label="Interview type" htmlFor="iv-type" hint={TYPE_HELP[type]}><Select id="iv-type" value={type} onChange={(e) => setType(e.target.value)}>{INTERVIEW_TYPES.map((t) => <option key={t} value={t}>{t === 'hr' ? 'HR' : titleCase(t)}</option>)}</Select></Field>
            <Field label="Difficulty" htmlFor="iv-diff"><Select id="iv-diff" value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>{DIFFICULTIES.map((d) => <option key={d} value={d}>{titleCase(d)}</option>)}</Select></Field>
            <Field label="Number of questions" htmlFor="iv-count"><Select id="iv-count" value={count} onChange={(e) => setCount(Number(e.target.value))}>{[3, 5, 7, 10].map((n) => <option key={n} value={n}>{n}</option>)}</Select></Field>
            <Button type="submit" loading={start.isPending} disabled={!role || !aiReady} className="w-full">{start.isPending ? 'Writing your questions…' : 'Start interview'}</Button>
            {start.isError && <FormError message={errorMessage(start.error)} />}
          </form>
        </SectionCard>

        <div className="space-y-6 lg:col-span-3">
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard label="Completed interviews" value={a?.sessions ?? 0} />
            <StatCard label="Questions answered" value={a?.answered ?? 0} />
            <StatCard label="Average score" value={a?.averageScore != null ? `${a.averageScore}/10` : '–'} />
          </div>
          <SectionCard title="Performance by topic" description="Average score per topic across all your answers.">
            {analytics.isLoading && <Skeleton className="h-48 w-full" />}
            {analytics.isError && <ErrorState error={analytics.error} onRetry={() => analytics.refetch()} />}
            {a && a.byTopic.length === 0 && <EmptyState title="No data yet" description="Answer a few questions to see which topics are strongest." />}
            {a && a.byTopic.length > 0 && (<>
              <TopicBars data={a.byTopic.map((t) => ({ label: t.topic, average: t.average }))} />
              <table className="sr-only"><caption>Average score by topic</caption><tbody>{a.byTopic.map((t) => <tr key={t.topic}><td>{t.topic}</td><td>{t.average} out of 10 across {t.answered} answers</td></tr>)}</tbody></table>
              {a.trend.length > 1 && <div className="mt-4"><p className="mb-1 text-sm font-medium">Score trend</p><SessionTrend data={a.trend.map((t) => ({ label: new Date(t.at).toLocaleDateString(), score: t.score }))} /><ul className="sr-only">{a.trend.map((t) => <li key={t.sessionId}>{new Date(t.at).toLocaleDateString()}: {t.score} out of 100</li>)}</ul></div>}
            </>)}
          </SectionCard>
        </div>
      </div>

      <SectionCard className="mt-6" title="Interview history">
        {sessions.isLoading && <Skeleton className="h-24 w-full" />}
        {sessions.isError && <ErrorState error={sessions.error} onRetry={() => sessions.refetch()} />}
        {sessions.data && sessions.data.data.length === 0 && <EmptyState title="No interviews yet" description="Start your first mock interview." />}
        <ul className="divide-y">{sessions.data?.data.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div><p className="font-medium">{careerRoleLabel(s.role)} · {s.type === 'hr' ? 'HR' : titleCase(s.type)} · {titleCase(s.difficulty)}</p><p className="text-xs text-muted-foreground">{formatDate(s.startedAt)} · {s.answeredCount}/{s.questionCount} answered</p></div>
            <div className="flex items-center gap-3">
              {s.status === 'completed' ? <Badge variant={(s.overallScore ?? 0) >= 70 ? 'success' : (s.overallScore ?? 0) >= 45 ? 'warning' : 'danger'}>{s.overallScore}/100</Badge> : <Badge variant="warning">In progress</Badge>}
              <Link className="text-sm text-primary underline" to={s.status === 'completed' ? `/app/ai/interviews/${s.id}/results` : `/app/ai/interviews/${s.id}`}>{s.status === 'completed' ? 'View results' : 'Continue'}</Link>
              <button className="text-muted-foreground hover:text-destructive" aria-label={`Delete interview from ${formatDate(s.startedAt)}`} onClick={() => setToDelete(s)}><Trash2 className="h-4 w-4" /></button>
            </div>
          </li>))}</ul>
        <Pagination meta={sessions.data?.meta} onPage={setPage} />
      </SectionCard>
      <ConfirmDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)} title="Delete this interview?" description="The questions, your answers and the feedback will be permanently deleted." confirmLabel="Delete interview" destructive loading={del.isPending} onConfirm={() => toDelete && del.mutate(toDelete.id)} />
    </div>
  );
}
