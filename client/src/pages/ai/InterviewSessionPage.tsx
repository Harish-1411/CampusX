import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Circle, Lightbulb, SkipForward } from 'lucide-react';
import { AI_LIMITS, careerRoleLabel, type InterviewEvaluation, type InterviewQuestionDto, type InterviewSessionDto } from '@campusx/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState, FormError, PageHeader } from '@/components/common';
import { ApiError, errorMessage } from '@/lib/api';
import { aiApi, type AnswerResult } from '@/lib/ai';
import { cn, titleCase } from '@/lib/utils';
import { BulletList, Markdown, ScoreBar, SectionCard } from '@/features/ai/components';

export function Feedback({ q }: { q: InterviewQuestionDto }) {
  const e = q.evaluation as InterviewEvaluation | null;
  if (q.status === 'skipped') return <p className="text-sm text-muted-foreground">You skipped this question.</p>;
  if (!e) return null;
  return (
    <div className="space-y-4" data-testid="feedback">
      <div className="flex items-center gap-3"><span className="font-display text-3xl font-semibold tabular-nums">{e.score}<span className="text-base text-muted-foreground">/10</span></span><span className="text-sm text-muted-foreground">for this answer</span></div>
      <div className="grid gap-3 sm:grid-cols-2">
        {([['Correctness', e.criteria.correctness], ['Depth', e.criteria.depth], ['Clarity', e.criteria.clarity], ['Structure', e.criteria.structure]] as const).map(([k, v]) => <ScoreBar key={k} label={k} value={Math.round(v * 10)} />)}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div><h3 className="mb-1.5 text-sm font-semibold text-green-800">What went well</h3><BulletList items={e.strengths} empty="Nothing specific noted." /></div>
        <div><h3 className="mb-1.5 text-sm font-semibold text-amber-800">How to improve</h3><BulletList items={e.improvements} empty="Nothing specific noted." /></div>
      </div>
      {e.improvedAnswer && <div className="rounded-md border bg-accent/40 p-3"><h3 className="mb-1 text-sm font-semibold">A stronger answer might look like</h3><Markdown>{e.improvedAnswer}</Markdown></div>}
      {q.expectedPoints && q.expectedPoints.length > 0 && <div><h3 className="mb-1.5 text-sm font-semibold">A strong answer covers</h3><BulletList items={q.expectedPoints} /></div>}
      {e.followUps.length > 0 && <div><h3 className="mb-1.5 text-sm font-semibold">Possible follow-up questions</h3><BulletList items={e.followUps} /></div>}
    </div>
  );
}

export default function InterviewSessionPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const session = useQuery({ queryKey: ['ai', 'interview', id], queryFn: () => aiApi.interview(id!) });
  const [viewing, setViewing] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [showHint, setShowHint] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const questions = session.data?.questions ?? [];
  const firstPending = useMemo(() => questions.find((q) => q.status === 'pending'), [questions]);
  const current = questions.find((q) => q.id === viewing) ?? firstPending ?? questions[questions.length - 1];
  useEffect(() => { setShowHint(false); setError(null); }, [current?.id]);

  /** Writes the server's answer into the cache immediately so the UI never flashes back to an empty question. */
  const patch = (r: AnswerResult) => qc.setQueryData<InterviewSessionDto>(['ai', 'interview', id], (old) => old && ({ ...old, answeredCount: r.session.answeredCount, overallScore: r.session.overallScore, questions: old.questions?.map((x) => (x.id === r.question.id ? r.question : x)) }));
  const sync = () => { void qc.invalidateQueries({ queryKey: ['ai', 'interview', id] }); void qc.invalidateQueries({ queryKey: ['ai', 'interviews'] }); void qc.invalidateQueries({ queryKey: ['ai', 'interview-analytics'] }); void qc.invalidateQueries({ queryKey: ['ai', 'dashboard'] }); };
  const answer = useMutation({
    mutationFn: (v: { qid: string; text: string }) => aiApi.answer(id!, v.qid, v.text),
    onSuccess: (r) => { setError(null); patch(r); setViewing(r.question.id); sync(); setDrafts((d) => { const { [r.question.id]: _drop, ...rest } = d; return rest; }); },
    onError: (e) => setError(e instanceof ApiError && e.code === 'ALREADY_ANSWERED' ? 'This question was already answered. Refreshing…' : errorMessage(e)),
  });
  const skip = useMutation({ mutationFn: (qid: string) => aiApi.skip(id!, qid), onSuccess: (r) => { patch(r); setViewing(null); sync(); }, onError: (e) => setError(errorMessage(e)) });
  const finish = useMutation({ mutationFn: () => aiApi.complete(id!), onSuccess: () => { sync(); navigate(`/app/ai/interviews/${id}/results`); }, onError: (e) => setError(errorMessage(e)) });

  if (session.isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-64" /><Skeleton className="h-64 w-full" /></div>;
  if (session.isError || !session.data) return <ErrorState error={session.error} onRetry={() => session.refetch()} />;
  const s = session.data;
  if (s.status === 'completed') return <Navigate to={`/app/ai/interviews/${s.id}/results`} replace />;
  if (!current) return <ErrorState error={new Error('No questions')} />;

  const draft = drafts[current.id] ?? '';
  const answered = s.answeredCount; const handled = questions.filter((q) => q.status !== 'pending').length;
  const busy = answer.isPending || skip.isPending || finish.isPending;

  return (
    <div>
      <Link to="/app/ai/interviews" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden />All interviews</Link>
      <PageHeader title={`${careerRoleLabel(s.role)} interview`} description={`${s.type === 'hr' ? 'HR' : titleCase(s.type)} · ${titleCase(s.difficulty)} · ${handled} of ${s.questionCount} questions handled`}
        actions={<Button onClick={() => finish.mutate()} loading={finish.isPending} disabled={answered === 0 || answer.isPending} title={answered === 0 ? 'Answer at least one question first' : undefined}>Finish and see results</Button>} />
      <div className="h-2 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-label="Interview progress" aria-valuenow={handled} aria-valuemin={0} aria-valuemax={s.questionCount}><div className="h-full bg-primary transition-all" style={{ width: `${(handled / s.questionCount) * 100}%` }} /></div>

      <div className="mt-6 grid gap-6 lg:grid-cols-4">
        <nav aria-label="Questions" className="lg:col-span-1"><ol className="flex gap-2 overflow-x-auto lg:flex-col">
          {questions.map((q) => (
            <li key={q.id}><button onClick={() => setViewing(q.id)} aria-current={q.id === current.id ? 'step' : undefined} disabled={q.status === 'pending' && q.id !== firstPending?.id}
              className={cn('flex w-full min-w-28 items-center gap-2 rounded-md border px-3 py-2 text-left text-sm disabled:opacity-50', q.id === current.id ? 'border-primary bg-accent' : 'bg-card hover:bg-secondary')}>
              {q.status === 'answered' ? <CheckCircle2 className="h-4 w-4 shrink-0 text-green-600" aria-label="Answered" /> : q.status === 'skipped' ? <SkipForward className="h-4 w-4 shrink-0 text-muted-foreground" aria-label="Skipped" /> : <Circle className="h-4 w-4 shrink-0 text-muted-foreground" aria-label="Not answered" />}
              <span>Question {q.order}</span>{q.evaluation && <span className="ml-auto tabular-nums text-xs text-muted-foreground">{(q.evaluation as InterviewEvaluation).score}/10</span>}
            </button></li>))}
        </ol></nav>

        <div className="space-y-4 lg:col-span-3">
          <SectionCard title={`Question ${current.order} of ${s.questionCount}`} actions={<div className="flex gap-1.5"><Badge variant="muted">{current.type === 'hr' ? 'HR' : titleCase(current.type)}</Badge><Badge>{current.topic}</Badge></div>}>
            <p className="text-base font-medium" id="question-text">{current.text}</p>
            {current.status === 'pending' && current.hint && (
              <div className="mt-3">{showHint ? <p className="flex items-start gap-2 rounded-md bg-amber-50 p-2.5 text-sm text-amber-900" role="note"><Lightbulb className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{current.hint}</p> : <Button variant="ghost" size="sm" onClick={() => setShowHint(true)}><Lightbulb className="mr-1 h-4 w-4" aria-hidden />Show a hint</Button>}</div>
            )}
            {current.status === 'pending' ? (
              <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); if (draft.trim().length >= 3) answer.mutate({ qid: current.id, text: draft }); }}>
                <Textarea aria-label="Your answer" aria-describedby="question-text" rows={8} maxLength={AI_LIMITS.answerMaxChars} value={draft} disabled={busy} onChange={(e) => setDrafts((d) => ({ ...d, [current.id]: e.target.value }))} placeholder="Write your answer as you would say it in an interview. For coding questions you can include code." />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs tabular-nums text-muted-foreground">{draft.length}/{AI_LIMITS.answerMaxChars}</span>
                  <div className="flex gap-2"><Button type="button" variant="outline" onClick={() => skip.mutate(current.id)} loading={skip.isPending} disabled={busy}>Skip</Button><Button type="submit" loading={answer.isPending} disabled={draft.trim().length < 3 || busy}>{answer.isPending ? 'Evaluating your answer…' : 'Submit answer'}</Button></div>
                </div>
                {error && <FormError message={error} />}
              </form>
            ) : (
              <div className="mt-4 space-y-4">
                <div><h3 className="mb-1 text-sm font-semibold">Your answer</h3><p className="whitespace-pre-wrap rounded-md bg-secondary p-3 text-sm">{current.answer ?? '—'}</p></div>
                <Feedback q={current} />
                {firstPending && <Button onClick={() => setViewing(firstPending.id)}>Next question</Button>}
                {!firstPending && <p className="text-sm text-muted-foreground">That was the last question. Use “Finish and see results” to save your score and get a written summary.</p>}
              </div>
            )}
          </SectionCard>
        </div>
      </div>
    </div>
  );
}
