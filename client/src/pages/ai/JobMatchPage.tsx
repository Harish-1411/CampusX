import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { AI_LIMITS, type JobDescriptionDto } from '@campusx/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ConfirmDialog, EmptyState, ErrorState, Field, FormError, PageHeader, Pagination } from '@/components/common';
import { errorMessage } from '@/lib/api';
import { aiApi } from '@/lib/ai';
import { cn, formatDate } from '@/lib/utils';
import { AiConfigBanner, BulletList, Chips, JobProgress, ScoreRing, SectionCard, UploadDropzone, useAiStatus } from '@/features/ai/components';

export default function JobMatchPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const status = useAiStatus();
  const aiReady = status.data?.configured !== false;
  const [mode, setMode] = useState<'paste' | 'upload'>('paste');
  const [title, setTitle] = useState(''); const [company, setCompany] = useState(''); const [text, setText] = useState('');
  const [jobId, setJobId] = useState(''); const [resumeId, setResumeId] = useState('');
  const [jobPage, setJobPage] = useState(1); const [matchPage, setMatchPage] = useState(1);
  const [toDelete, setToDelete] = useState<JobDescriptionDto | null>(null);

  const jobs = useQuery({ queryKey: ['ai', 'jobs', jobPage], queryFn: () => aiApi.jobs({ page: jobPage, limit: 6 }) });
  const resumes = useQuery({ queryKey: ['ai', 'resumes', 'all'], queryFn: () => aiApi.resumes({ limit: 20 }) });
  const matches = useQuery({ queryKey: ['ai', 'matches', matchPage], queryFn: () => aiApi.matches({ page: matchPage, limit: 6 }) });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['ai', 'jobs'] }); void qc.invalidateQueries({ queryKey: ['ai', 'matches'] }); };

  const created = (j: JobDescriptionDto) => { setTitle(''); setCompany(''); setText(''); setJobId(j.id); setJobPage(1); refresh(); };
  const paste = useMutation({ mutationFn: () => aiApi.createJob({ title: title.trim(), company: company.trim() || null, text }), onSuccess: created });
  const upload = useMutation({ mutationFn: (f: File) => aiApi.uploadJob(f, { title: title.trim() || undefined, company: company.trim() || undefined }), onSuccess: created });
  const del = useMutation({ mutationFn: (id: string) => aiApi.deleteJob(id), onSuccess: (_r, id) => { setToDelete(null); if (jobId === id) setJobId(''); refresh(); } });
  const delMatch = useMutation({ mutationFn: (id: string) => aiApi.deleteMatch(id), onSuccess: refresh });
  const compare = useMutation({ mutationFn: () => aiApi.startMatch(jobId, resumeId || resumeList[0]?.id || ''), onSuccess: (m) => { refresh(); navigate(`/app/ai/jobs/matches/${m.id}`); } });

  const resumeList = resumes.data?.data ?? [];
  const chosenResume = resumeId || resumeList[0]?.id || '';
  const textLen = text.trim().length;
  const canPaste = title.trim().length >= 2 && textLen >= AI_LIMITS.jobTextMinChars;

  return (
    <div>
      <PageHeader title="Job description matcher" description="Compare your resume with a job description to see which required skills you already show, which are missing, and how to improve honestly." />
      <AiConfigBanner status={status.data} />
      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title="1. Add a job description" description="Paste the text or upload a PDF, DOCX or TXT file.">
          <div role="tablist" aria-label="How to add the job description" className="mb-4 inline-flex rounded-md border p-0.5">
            {(['paste', 'upload'] as const).map((m) => <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={cn('rounded px-3 py-1 text-sm font-medium', mode === m ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')}>{m === 'paste' ? 'Paste text' : 'Upload file'}</button>)}
          </div>
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Job title" htmlFor="job-title"><Input id="job-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={150} placeholder="e.g. Full Stack Developer" /></Field>
              <Field label="Company (optional)" htmlFor="job-company"><Input id="job-company" value={company} onChange={(e) => setCompany(e.target.value)} maxLength={150} /></Field>
            </div>
            {mode === 'paste' ? (<>
              <Field label="Job description text" htmlFor="job-text" hint={`${textLen.toLocaleString()} / ${AI_LIMITS.jobTextMaxChars.toLocaleString()} characters (at least ${AI_LIMITS.jobTextMinChars})`}>
                <Textarea id="job-text" rows={9} value={text} onChange={(e) => setText(e.target.value)} maxLength={AI_LIMITS.jobTextMaxChars} placeholder="Paste the full job description, including requirements and responsibilities." />
              </Field>
              <Button onClick={() => paste.mutate()} loading={paste.isPending} disabled={!canPaste}>Save job description</Button>
              {paste.isError && <FormError message={errorMessage(paste.error)} />}
            </>) : (<>
              <UploadDropzone id="job-file" title="Drag and drop a job description" allowed={['pdf', 'docx', 'txt']} maxBytes={3 * 1024 * 1024} busy={upload.isPending} onFile={(f) => upload.mutate(f)} />
              {upload.isError && <FormError message={errorMessage(upload.error)} />}
            </>)}
          </div>
        </SectionCard>

        <SectionCard title="2. Compare with your resume" description="Pick a saved job description and one of your resumes.">
          <div className="space-y-3">
            <Field label="Saved job description" htmlFor="pick-job">
              <Select id="pick-job" value={jobId} onChange={(e) => setJobId(e.target.value)}><option value="">Choose a job description…</option>{jobs.data?.data.map((j) => <option key={j.id} value={j.id}>{j.title}{j.company ? ` — ${j.company}` : ''}</option>)}</Select>
            </Field>
            <Field label="Resume" htmlFor="pick-resume">
              <Select id="pick-resume" value={chosenResume} onChange={(e) => setResumeId(e.target.value)} disabled={resumeList.length === 0}>{resumeList.length === 0 ? <option value="">No resumes uploaded</option> : resumeList.map((r) => <option key={r.id} value={r.id}>{r.originalName}</option>)}</Select>
            </Field>
            {resumeList.length === 0 && !resumes.isLoading && <p className="text-sm text-muted-foreground">You need a resume first. <Link className="text-primary underline" to="/app/ai/resumes">Upload one</Link>.</p>}
            <Button onClick={() => compare.mutate()} loading={compare.isPending} disabled={!jobId || !chosenResume || !aiReady}>Compare</Button>
            {compare.isError && <FormError message={errorMessage(compare.error)} />}
            <p className="text-xs text-muted-foreground">The comparison only reports skills that literally appear in your resume. It never adds experience or skills you do not have.</p>
          </div>
        </SectionCard>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <SectionCard title="Saved job descriptions">
          {jobs.isLoading && <Skeleton className="h-24 w-full" />}
          {jobs.isError && <ErrorState error={jobs.error} onRetry={() => jobs.refetch()} />}
          {jobs.data && jobs.data.data.length === 0 && <EmptyState title="No job descriptions yet" description="Add one to start comparing." />}
          <ul className="divide-y">{jobs.data?.data.map((j) => (
            <li key={j.id} className="flex items-center justify-between gap-3 py-2.5">
              <button className={cn('min-w-0 text-left text-sm', jobId === j.id && 'font-semibold text-primary')} onClick={() => setJobId(j.id)} aria-pressed={jobId === j.id}><span className="block truncate">{j.title}</span><span className="text-xs text-muted-foreground">{j.company ? `${j.company} · ` : ''}{formatDate(j.createdAt)}</span></button>
              <Button size="icon" variant="ghost" onClick={() => setToDelete(j)} aria-label={`Delete job description ${j.title}`}><Trash2 className="h-4 w-4 text-destructive" /></Button>
            </li>))}</ul>
          <Pagination meta={jobs.data?.meta} onPage={setJobPage} />
        </SectionCard>
        <SectionCard title="Match history">
          {matches.isLoading && <Skeleton className="h-24 w-full" />}
          {matches.isError && <ErrorState error={matches.error} onRetry={() => matches.refetch()} />}
          {matches.data && matches.data.data.length === 0 && <EmptyState title="No comparisons yet" />}
          <ul className="divide-y">{matches.data?.data.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <div className="min-w-0"><Link className="block truncate font-medium text-primary underline" to={`/app/ai/jobs/matches/${m.id}`}>{m.jobTitle ?? 'Job'}</Link><span className="text-xs text-muted-foreground">{m.resumeName} · {formatDate(m.createdAt)}</span></div>
              <div className="flex items-center gap-2">{m.status === 'completed' ? <Badge variant={(m.matchPercentage ?? 0) >= 70 ? 'success' : (m.matchPercentage ?? 0) >= 45 ? 'warning' : 'danger'}>{m.matchPercentage}% match</Badge> : <Badge variant={m.status === 'failed' ? 'danger' : 'warning'}>{m.status}</Badge>}
                <button className="text-muted-foreground hover:text-destructive disabled:opacity-40" disabled={m.status === 'queued' || m.status === 'processing'} aria-label={`Delete comparison for ${m.jobTitle ?? 'job'}`} onClick={() => delMatch.mutate(m.id)}><Trash2 className="h-4 w-4" /></button></div>
            </li>))}</ul>
          <Pagination meta={matches.data?.meta} onPage={setMatchPage} />
        </SectionCard>
      </div>
      <ConfirmDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)} title="Delete this job description?" description={`“${toDelete?.title ?? ''}” and its comparisons will be permanently deleted.`} confirmLabel="Delete" destructive loading={del.isPending} onConfirm={() => toDelete && del.mutate(toDelete.id)} />
    </div>
  );
}

export function JobMatchResultPage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: ['ai', 'match', id], queryFn: () => aiApi.match(id!), refetchInterval: (query) => { const s = query.state.data?.status; return s === 'queued' || s === 'processing' ? 1500 : false; } });
  const back = <Link to="/app/ai/jobs" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden />Job matcher</Link>;
  if (q.isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-72" /><Skeleton className="h-64 w-full" /></div>;
  if (q.isError || !q.data) return <>{back}<ErrorState error={q.error} onRetry={() => q.refetch()} /></>;
  const m = q.data; const running = m.status === 'queued' || m.status === 'processing';
  return (
    <div>
      {back}
      <PageHeader title={m.jobTitle ?? 'Job match'} description={`Compared with ${m.resumeName ?? 'your resume'} · ${formatDate(m.createdAt)}`} />
      {(running || m.status === 'failed') && <div className="mb-6"><JobProgress stage={m.stage} status={m.status} error={m.error} /></div>}
      {m.status === 'completed' && (
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="flex items-center justify-center rounded-lg border bg-card p-5"><ScoreRing value={m.matchPercentage} label="Match" caption="Estimate based on your resume text" /></div>
            <div className="rounded-lg border bg-card p-5 md:col-span-2">
              <h2 className="font-display text-base font-semibold">Summary</h2><p className="mt-2 text-sm">{m.summary || 'No summary was provided.'}</p>
              <p className="mt-3 text-xs text-muted-foreground" role="note">{m.disclaimer}</p>
            </div>
          </div>
          <div className="grid gap-6 md:grid-cols-2">
            <SectionCard title="Required skills you show" description={`${m.matchedRequired?.length ?? 0} of ${m.requirements?.required.length ?? 0}`}><Chips items={m.matchedRequired ?? []} variant="good" empty="None of the required skills were found in your resume." /></SectionCard>
            <SectionCard title="Required skills missing"><Chips items={m.missingRequired ?? []} variant="bad" empty="You show every required skill." /></SectionCard>
            <SectionCard title="Preferred skills you show"><Chips items={m.matchedPreferred ?? []} variant="good" empty="None found." /></SectionCard>
            <SectionCard title="Preferred skills missing"><Chips items={m.missingPreferred ?? []} variant="warn" empty="Nothing missing." /></SectionCard>
          </div>
          <SectionCard title="Relevant experience" description={`AI-judged relevance of your experience, internships and projects: ${m.relevantExperience?.rating ?? 0}/100`}><BulletList items={m.relevantExperience?.notes ?? []} empty="No notes." /></SectionCard>
          <div className="grid gap-6 md:grid-cols-2">
            <SectionCard title="Keywords to add — only if true" description="These appear in the job description but not in your resume. Add one only where you genuinely have the skill."><Chips items={m.keywordRecommendations?.addIfTrue ?? []} empty="No keywords to add." /></SectionCard>
            <SectionCard title="Skills worth learning" description="Required skills you are missing."><Chips items={m.keywordRecommendations?.learn ?? []} variant="warn" empty="Nothing to learn for this job." /></SectionCard>
          </div>
          <SectionCard title="Your improvement plan">
            {(m.improvementPlan ?? []).length === 0 ? <p className="text-sm text-muted-foreground">No steps suggested.</p> : <ol className="space-y-3">{m.improvementPlan!.map((p) => <li key={p.action} className="flex gap-3"><Badge variant={p.priority === 'high' ? 'danger' : p.priority === 'medium' ? 'warning' : 'muted'} className="h-fit shrink-0">{p.priority}</Badge><div><p className="text-sm font-medium">{p.action}</p>{p.why && <p className="text-sm text-muted-foreground">{p.why}</p>}</div></li>)}</ol>}
          </SectionCard>
        </div>
      )}
    </div>
  );
}
