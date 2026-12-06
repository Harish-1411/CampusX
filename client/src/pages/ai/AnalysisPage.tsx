import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Eye, RefreshCw, ShieldAlert } from 'lucide-react';
import { CAREER_ROLES, careerRoleLabel, type ResumeAnalysisDto } from '@campusx/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState, FormError, PageHeader, StatCard } from '@/components/common';
import { errorMessage } from '@/lib/api';
import { aiApi } from '@/lib/ai';
import { cn, formatDate } from '@/lib/utils';
import { BulletList, Chips, JobProgress, ScoreBar, ScoreRing, SectionCard } from '@/features/ai/components';
import { CategoryBars } from '@/features/ai/LazyCharts';

const TABS = [{ id: 'overview', label: 'Overview' }, { id: 'ats', label: 'ATS details' }, { id: 'extracted', label: 'Extracted information' }, { id: 'improve', label: 'Language & format' }] as const;
type Tab = (typeof TABS)[number]['id'];

export default function AnalysisPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('overview');
  const [reRun, setReRun] = useState(false);
  const [role, setRole] = useState('general');
  const [showText, setShowText] = useState(false);

  const q = useQuery({
    queryKey: ['ai', 'analysis', id], queryFn: () => aiApi.analysis(id!),
    refetchInterval: (query) => { const s = query.state.data?.status; return s === 'queued' || s === 'processing' ? 1500 : false; },
  });
  const a = q.data;
  const text = useQuery({ queryKey: ['ai', 'preview', a?.resumeId], queryFn: () => aiApi.previewResume(a!.resumeId), enabled: showText && !!a });
  const again = useMutation({ mutationFn: (r: string) => aiApi.analyze(a!.resumeId, r), onSuccess: (n) => { setReRun(false); void qc.invalidateQueries({ queryKey: ['ai'] }); navigate(`/app/ai/resumes/analyses/${n.id}`); } });

  if (q.isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-72" /><Skeleton className="h-40 w-full" /><Skeleton className="h-72 w-full" /></div>;
  if (q.isError || !a) return <><BackLink /><ErrorState error={q.error} onRetry={() => q.refetch()} /></>;

  const running = a.status === 'queued' || a.status === 'processing';
  return (
    <div>
      <BackLink />
      <PageHeader title={a.resumeName ?? 'Resume analysis'} description={`Target role: ${careerRoleLabel(a.targetRole)} · ${formatDate(a.createdAt)}`}
        actions={<><Button variant="outline" onClick={() => setShowText(true)}><Eye className="mr-1.5 h-4 w-4" aria-hidden />Resume preview</Button><Button onClick={() => { setRole(a.targetRole); setReRun(true); }} disabled={running}><RefreshCw className="mr-1.5 h-4 w-4" aria-hidden />Analyze again</Button></>} />
      {(running || a.status === 'failed') && (
        <div className="mb-6 space-y-3">
          <JobProgress stage={a.stage} status={a.status} error={a.error} />
          {running && <p className="text-sm text-muted-foreground">This usually takes under a minute. You can leave this page; the analysis keeps running and appears in your history.</p>}
          {a.status === 'failed' && <Button onClick={() => { setRole(a.targetRole); setReRun(true); }}>Try again</Button>}
        </div>
      )}
      {a.status === 'completed' && <Results a={a} tab={tab} setTab={setTab} />}

      <Dialog open={reRun} onOpenChange={setReRun}>
        <DialogContent>
          <DialogHeader><DialogTitle>Analyze again</DialogTitle><DialogDescription>Re-run the analysis, optionally for a different target role.</DialogDescription></DialogHeader>
          <Label htmlFor="rerun-role">Target role</Label>
          <Select id="rerun-role" value={role} onChange={(e) => setRole(e.target.value)}><option value="general">General (no specific role)</option>{CAREER_ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</Select>
          {again.isError && <FormError message={errorMessage(again.error)} />}
          <DialogFooter><Button variant="outline" onClick={() => setReRun(false)}>Cancel</Button><Button loading={again.isPending} onClick={() => again.mutate(role)}>Start</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={showText} onOpenChange={setShowText}>
        <DialogContent className="max-w-3xl">
          <DialogHeader><DialogTitle>Resume preview</DialogTitle><DialogDescription>The text as a parser reads it.</DialogDescription></DialogHeader>
          {text.isLoading && <Skeleton className="h-48 w-full" />}
          {text.isError && <ErrorState error={text.error} />}
          {text.data && <pre tabIndex={0} aria-label="Extracted resume text" className="max-h-96 overflow-auto whitespace-pre-wrap rounded-md border bg-secondary p-3 text-xs">{text.data.text}</pre>}
        </DialogContent>
      </Dialog>
    </div>
  );
}

const BackLink = () => <Link to="/app/ai/resumes" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden />All resumes</Link>;

function Results({ a, tab, setTab }: { a: ResumeAnalysisDto; tab: Tab; setTab: (t: Tab) => void }) {
  const ats = a.ats!; const x = a.extracted!; const s = a.structure!;
  return (
    <div className="space-y-6">
      {a.injectionSuspected && (
        <div role="alert" className="flex gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"><ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          <p><b>Unusual text detected.</b> Your resume contains text that looks like instructions to an AI, or many hidden characters. CampusX treated it as ordinary content and ignored it. Hidden or instruction-like text can also get a resume rejected by employers’ systems, so consider removing it.</p></div>
      )}
      <div className="grid gap-4 md:grid-cols-4">
        <div className="flex items-center justify-center rounded-lg border bg-card p-5"><ScoreRing value={a.completenessScore} label="Completeness" caption="How much of a standard resume is present" /></div>
        <div className="flex items-center justify-center rounded-lg border bg-card p-5"><ScoreRing value={a.atsScore} label="ATS estimate" caption="Estimate only, not a guarantee" /></div>
        <StatCard label="Skills identified" value={a.skillsCount ?? 0} hint={`${x.skills.technical.length} technical · ${x.skills.soft.length} soft`} />
        <StatCard label="Sections found" value={`${s.sectionsDetected.length}`} hint={s.missingSections.length ? `Missing: ${s.missingSections.join(', ')}` : 'All core sections present'} />
      </div>
      <p role="note" className="rounded-lg border bg-accent/50 p-3 text-sm"><b>About the ATS score:</b> {ats.disclaimer}</p>

      <div role="tablist" aria-label="Analysis sections" className="flex flex-wrap gap-1 border-b">
        {TABS.map((t) => (
          <button key={t.id} role="tab" id={`tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`panel-${t.id}`} onClick={() => setTab(t.id)}
            className={cn('-mb-px border-b-2 px-4 py-2 text-sm font-medium', tab === t.id ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}>{t.label}</button>
        ))}
      </div>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="space-y-6">
        {tab === 'overview' && (<>
          <div className="grid gap-6 md:grid-cols-2">
            <SectionCard title="Strengths"><BulletList items={ats.strengths} empty="No specific strengths were highlighted." /></SectionCard>
            <SectionCard title="Weaknesses"><BulletList items={ats.weaknesses} empty="No major weaknesses found." /></SectionCard>
          </div>
          <SectionCard title="Recommended actions" description="Highest impact first. Only change your resume to reflect things you have genuinely done.">
            {ats.actionPlan.length === 0 ? <BulletList items={ats.suggestions} empty="No actions suggested." /> : (
              <ol className="space-y-3">{ats.actionPlan.map((p) => (
                <li key={p.action} className="flex gap-3"><Badge variant={p.priority === 'high' ? 'danger' : p.priority === 'medium' ? 'warning' : 'muted'} className="h-fit shrink-0">{p.priority}</Badge><div><p className="text-sm font-medium">{p.action}</p>{p.why && <p className="text-sm text-muted-foreground">{p.why}</p>}</div></li>
              ))}</ol>
            )}
          </SectionCard>
          {a.missingInformation && a.missingInformation.length > 0 && <SectionCard title="Missing information"><BulletList items={a.missingInformation} /></SectionCard>}
        </>)}

        {tab === 'ats' && (<>
          <SectionCard title="Category scores" description="Nine areas, weighted into the overall estimate. Each has a plain-language explanation.">
            <CategoryBars data={ats.categories.map((c) => ({ label: c.label, score: c.score }))} />
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              {ats.categories.map((c) => <ScoreBar key={c.key} label={`${c.label} (${c.weight}% of total)`} value={c.score} hint={c.notes.join(' ')} />)}
            </div>
          </SectionCard>
          <div className="grid gap-6 md:grid-cols-2">
            <SectionCard title="Keywords found" description={`Matched against common ${careerRoleLabel(a.targetRole)} requirements.`}><Chips items={ats.matchedKeywords} variant="good" empty="No role keywords were found." /></SectionCard>
            <SectionCard title="Missing keywords" description="Add these only if you genuinely have the skill."><Chips items={ats.missingKeywords} variant="bad" empty={a.targetRole === 'general' ? 'Choose a target role to see missing keywords.' : 'No important keywords are missing.'} /></SectionCard>
          </div>
          <SectionCard title="Improvement suggestions"><BulletList items={ats.suggestions} /></SectionCard>
        </>)}

        {tab === 'extracted' && (<>
          <SectionCard title="Personal information">
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              {[['Name', x.personal.name], ['Email', x.personal.email], ['Phone', x.personal.phone], ['Location', x.personal.location]].map(([k, v]) => <div key={k as string}><dt className="text-muted-foreground">{k}</dt><dd className="font-medium">{(v as string) ?? <span className="font-normal text-muted-foreground">Not found</span>}</dd></div>)}
              <div className="sm:col-span-2"><dt className="text-muted-foreground">Links</dt><dd>{x.personal.links.length ? x.personal.links.join(' · ') : <span className="text-muted-foreground">None found</span>}</dd></div>
            </dl>
          </SectionCard>
          {x.summary && <SectionCard title="Summary"><p className="text-sm">{x.summary}</p></SectionCard>}
          <SectionCard title="Education">{x.education.length === 0 ? <p className="text-sm text-muted-foreground">No education found.</p> : <ul className="space-y-2 text-sm">{x.education.map((e) => <li key={e.institution}><b>{e.institution}</b>{[e.degree, e.field].filter(Boolean).length ? ` — ${[e.degree, e.field].filter(Boolean).join(', ')}` : ''}<span className="block text-muted-foreground">{[e.period, e.grade].filter(Boolean).join(' · ')}</span></li>)}</ul>}</SectionCard>
          <div className="grid gap-6 md:grid-cols-2">
            <SectionCard title="Technical skills"><Chips items={x.skills.technical} empty="No technical skills found." /></SectionCard>
            <SectionCard title="Soft skills"><Chips items={x.skills.soft} empty="No soft skills listed." /></SectionCard>
          </div>
          {([['Work experience', x.experience], ['Internships', x.internships]] as const).map(([title, list]) => (
            <SectionCard key={title} title={title}>{list.length === 0 ? <p className="text-sm text-muted-foreground">None found.</p> : <ul className="space-y-3 text-sm">{list.map((e) => <li key={e.title + e.organization}><b>{e.title}</b>{e.organization ? ` · ${e.organization}` : ''}{e.period ? <span className="text-muted-foreground"> · {e.period}</span> : null}{e.highlights.length > 0 && <ul className="mt-1 list-disc pl-5 text-muted-foreground">{e.highlights.map((h) => <li key={h}>{h}</li>)}</ul>}</li>)}</ul>}</SectionCard>
          ))}
          <SectionCard title="Projects">{x.projects.length === 0 ? <p className="text-sm text-muted-foreground">No projects found.</p> : <ul className="space-y-3 text-sm">{x.projects.map((p) => <li key={p.name}><b>{p.name}</b>{p.description && <p className="text-muted-foreground">{p.description}</p>}{p.technologies.length > 0 && <div className="mt-1"><Chips items={p.technologies} /></div>}</li>)}</ul>}</SectionCard>
          <SectionCard title="Certifications">{x.certifications.length === 0 ? <p className="text-sm text-muted-foreground">None found.</p> : <ul className="space-y-1 text-sm">{x.certifications.map((c) => <li key={c.name}><b>{c.name}</b>{[c.issuer, c.year].filter(Boolean).length ? <span className="text-muted-foreground"> · {[c.issuer, c.year].filter(Boolean).join(' · ')}</span> : null}</li>)}</ul>}</SectionCard>
        </>)}

        {tab === 'improve' && (<>
          <SectionCard title="Resume structure" description="Measured directly from your resume text.">
            <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
              {[['Words', s.wordCount], ['Bullet points', s.bulletCount], ['Measurable results', s.quantifiedBulletCount], ['Action-verb bullets', `${Math.round(s.actionVerbRatio * 100)}%`], ['Estimated pages', s.estimatedPages]].map(([k, v]) => <div key={k as string}><dt className="text-muted-foreground">{k}</dt><dd className="font-display text-xl font-semibold tabular-nums">{v}</dd></div>)}
            </dl>
            <div className="mt-4 grid gap-4 sm:grid-cols-2"><div><p className="mb-1.5 text-sm font-medium">Sections detected</p><Chips items={s.sectionsDetected} variant="good" /></div><div><p className="mb-1.5 text-sm font-medium">Not found</p><Chips items={s.missingSections} variant="warn" empty="Nothing missing." /></div></div>
          </SectionCard>
          <SectionCard title="Grammar and language suggestions" description="Each suggestion quotes your own wording.">
            {(a.languageSuggestions ?? []).length === 0 ? <p className="text-sm text-muted-foreground">No wording issues were found.</p> : (
              <ul className="space-y-4">{a.languageSuggestions!.map((l) => (
                <li key={l.original} className="rounded-md border p-3 text-sm"><p className="text-muted-foreground line-through decoration-red-400">{l.original}</p><p className="mt-1 font-medium text-green-800">{l.suggestion}</p><p className="mt-1 text-xs text-muted-foreground">{l.reason}</p></li>
              ))}</ul>
            )}
          </SectionCard>
          <SectionCard title="Formatting recommendations"><BulletList items={a.formattingRecommendations ?? []} empty="No formatting changes recommended." /></SectionCard>
        </>)}
      </div>
    </div>
  );
}
