import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { careerRoleLabel, type InterviewEvaluation } from '@campusx/shared';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState, PageHeader, StatCard } from '@/components/common';
import { aiApi } from '@/lib/ai';
import { formatDate, titleCase } from '@/lib/utils';
import { BulletList, ScoreRing, SectionCard } from '@/features/ai/components';
import { TopicBars } from '@/features/ai/LazyCharts';
import { Feedback } from './InterviewSessionPage';

export default function InterviewResultsPage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: ['ai', 'interview', id], queryFn: () => aiApi.interview(id!) });
  if (q.isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-64" /><Skeleton className="h-64 w-full" /></div>;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const s = q.data; const qs = s.questions ?? [];
  const byTopic = Object.values(qs.filter((x) => x.evaluation).reduce<Record<string, { label: string; sum: number; n: number }>>((acc, x) => { const t = (acc[x.topic] ??= { label: x.topic, sum: 0, n: 0 }); t.sum += (x.evaluation as InterviewEvaluation).score; t.n += 1; return acc; }, {})).map((t) => ({ label: t.label, average: Math.round((t.sum / t.n) * 10) / 10 }));

  return (
    <div>
      <Link to="/app/ai/interviews" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden />All interviews</Link>
      <PageHeader title="Interview results" description={`${careerRoleLabel(s.role)} · ${s.type === 'hr' ? 'HR' : titleCase(s.type)} · ${titleCase(s.difficulty)} · ${formatDate(s.completedAt)}`} />
      {s.status !== 'completed' && <p role="status" className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">This interview is not finished yet. <Link className="underline" to={`/app/ai/interviews/${s.id}`}>Continue it</Link> to get your final results.</p>}
      <div className="grid gap-4 md:grid-cols-4">
        <div className="flex items-center justify-center rounded-lg border bg-card p-5"><ScoreRing value={s.overallScore} label="Overall score" caption="Average of your answered questions" /></div>
        <StatCard label="Answered" value={`${s.answeredCount}/${s.questionCount}`} hint={`${qs.filter((x) => x.status === 'skipped').length} skipped`} />
        <div className="rounded-lg border bg-card p-5 md:col-span-2"><h2 className="font-display text-base font-semibold">Overview</h2>
          {s.summary ? <p className="mt-2 text-sm">{s.summary.overview}</p> : <p className="mt-2 text-sm text-muted-foreground">{s.summaryUnavailable ? 'The written summary could not be generated right now, but every answer below has its own detailed feedback.' : 'No summary available.'}</p>}</div>
      </div>
      {s.summary && (
        <div className="mt-6 grid gap-6 md:grid-cols-3">
          <SectionCard title="Strengths"><BulletList items={s.summary.strengths} /></SectionCard>
          <SectionCard title="Areas to improve"><BulletList items={s.summary.improvements} /></SectionCard>
          <SectionCard title="Next steps"><BulletList items={s.summary.nextSteps} /></SectionCard>
        </div>
      )}
      {byTopic.length > 0 && <SectionCard className="mt-6" title="Topic-wise performance" description="Average score out of 10 in this interview."><TopicBars data={byTopic} /><ul className="sr-only">{byTopic.map((t) => <li key={t.label}>{t.label}: {t.average} out of 10</li>)}</ul></SectionCard>}
      <SectionCard className="mt-6" title="Question-by-question feedback">
        <ul className="space-y-3">{qs.map((x) => (
          <li key={x.id}><details className="rounded-md border p-3">
            <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm font-medium"><span>Q{x.order}. {x.text}</span><Badge variant="muted">{x.topic}</Badge>
              {x.status === 'answered' && x.evaluation ? <Badge variant={(x.evaluation as InterviewEvaluation).score >= 7 ? 'success' : (x.evaluation as InterviewEvaluation).score >= 4.5 ? 'warning' : 'danger'}>{(x.evaluation as InterviewEvaluation).score}/10</Badge> : <Badge variant="muted">{x.status}</Badge>}</summary>
            <div className="mt-3 space-y-3">{x.answer && <div><h3 className="mb-1 text-sm font-semibold">Your answer</h3><p className="whitespace-pre-wrap rounded-md bg-secondary p-3 text-sm">{x.answer}</p></div>}<Feedback q={x} /></div>
          </details></li>))}</ul>
      </SectionCard>
      <p className="mt-6 text-sm"><Link className="text-primary underline" to="/app/ai/interviews">Practise again</Link></p>
    </div>
  );
}
