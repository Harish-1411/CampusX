import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Eye, FileText, Sparkles, Trash2 } from 'lucide-react';
import { CAREER_ROLES, careerRoleLabel, type ResumeDto } from '@campusx/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ConfirmDialog, EmptyState, ErrorState, FormError, PageHeader, Pagination } from '@/components/common';
import { errorMessage, saveBlob } from '@/lib/api';
import { aiApi } from '@/lib/ai';
import { formatDate } from '@/lib/utils';
import { AiConfigBanner, Chips, formatBytes, PrivacyNote, SectionCard, UploadDropzone, useAiStatus } from '@/features/ai/components';

export default function ResumesPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const status = useAiStatus();
  const [page, setPage] = useState(1);
  const [histPage, setHistPage] = useState(1);
  const [analyzeFor, setAnalyzeFor] = useState<ResumeDto | null>(null);
  const [role, setRole] = useState('general');
  const [preview, setPreview] = useState<ResumeDto | null>(null);
  const [toDelete, setToDelete] = useState<ResumeDto | null>(null);
  const [toDeleteAnalysis, setToDeleteAnalysis] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const resumes = useQuery({ queryKey: ['ai', 'resumes', page], queryFn: () => aiApi.resumes({ page, limit: 5 }) });
  const history = useQuery({ queryKey: ['ai', 'analyses', histPage], queryFn: () => aiApi.analyses({ page: histPage, limit: 8 }) });
  const text = useQuery({ queryKey: ['ai', 'preview', preview?.id], queryFn: () => aiApi.previewResume(preview!.id), enabled: !!preview });

  const invalidate = () => { void qc.invalidateQueries({ queryKey: ['ai', 'resumes'] }); void qc.invalidateQueries({ queryKey: ['ai', 'analyses'] }); void qc.invalidateQueries({ queryKey: ['ai', 'dashboard'] }); };
  const upload = useMutation({ mutationFn: (f: File) => aiApi.uploadResume(f), onSuccess: (r) => { setUploadError(null); setPage(1); invalidate(); setAnalyzeFor(r); }, onError: (e) => setUploadError(errorMessage(e)) });
  const analyze = useMutation({ mutationFn: ({ id, role }: { id: string; role: string }) => aiApi.analyze(id, role), onSuccess: (a) => { setAnalyzeFor(null); invalidate(); navigate(`/app/ai/resumes/analyses/${a.id}`); } });
  const del = useMutation({ mutationFn: (id: string) => aiApi.deleteResume(id), onSuccess: () => { setToDelete(null); invalidate(); } });
  const delAnalysis = useMutation({ mutationFn: (id: string) => aiApi.deleteAnalysis(id), onSuccess: () => { setToDeleteAnalysis(null); invalidate(); } });
  const download = useMutation({ mutationFn: async (r: ResumeDto) => { const f = await aiApi.downloadResume(r.id); saveBlob(f.blob, r.originalName); } });
  const aiReady = status.data?.configured !== false;

  return (
    <div>
      <PageHeader title="Resume analyzer" description="Upload your resume to get a completeness score, an ATS compatibility estimate, extracted skills and concrete improvements." />
      <AiConfigBanner status={status.data} />
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-3 lg:col-span-2">
          <UploadDropzone onFile={(f) => upload.mutate(f)} busy={upload.isPending} />
          {uploadError && <FormError message={uploadError} />}
          <PrivacyNote />
        </div>

        <SectionCard className="lg:col-span-3" title="Your resumes" description="Only you can see these files. Deleting a resume also deletes its analyses and securely erases the stored file.">
          {resumes.isLoading && <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20 w-full" />)}</div>}
          {resumes.isError && <ErrorState error={resumes.error} onRetry={() => resumes.refetch()} />}
          {resumes.data && resumes.data.data.length === 0 && <EmptyState title="No resumes yet" description="Upload a PDF or DOCX resume to get started." />}
          <ul className="divide-y">
            {resumes.data?.data.map((r) => (
              <li key={r.id} className="py-4 first:pt-0">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 font-medium"><FileText className="h-4 w-4 shrink-0 text-primary" aria-hidden /><span className="truncate">{r.originalName}</span><Badge variant="muted">{r.kind.toUpperCase()}</Badge></p>
                    <p className="mt-1 text-xs text-muted-foreground">{formatBytes(r.size)}{r.pageCount ? ` · ${r.pageCount} page${r.pageCount === 1 ? '' : 's'}` : ''} · uploaded {formatDate(r.createdAt)}</p>
                    {r.latestAnalysis && (
                      <p className="mt-1 text-sm">
                        Latest: {r.latestAnalysis.status === 'completed'
                          ? <>completeness <b>{r.latestAnalysis.completenessScore}</b>/100 · ATS estimate <b>{r.latestAnalysis.atsScore}</b>/100 <span className="text-muted-foreground">({careerRoleLabel(r.latestAnalysis.targetRole)})</span> <Link className="text-primary underline" to={`/app/ai/resumes/analyses/${r.latestAnalysis.id}`}>View results</Link></>
                          : <>{r.latestAnalysis.status === 'failed' ? 'failed' : 'in progress'} <Link className="text-primary underline" to={`/app/ai/resumes/analyses/${r.latestAnalysis.id}`}>Open</Link></>}
                      </p>
                    )}
                    {r.warnings.length > 0 && <ul className="mt-1 space-y-0.5 text-xs text-amber-800">{r.warnings.map((w) => <li key={w}>⚠ {w}</li>)}</ul>}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" onClick={() => { setRole('general'); setAnalyzeFor(r); }} disabled={!aiReady}><Sparkles className="mr-1.5 h-3.5 w-3.5" aria-hidden />Analyze</Button>
                    <Button size="sm" variant="outline" onClick={() => setPreview(r)} aria-label={`Preview text of ${r.originalName}`}><Eye className="mr-1.5 h-3.5 w-3.5" aria-hidden />Preview</Button>
                    <Button size="icon" variant="outline" onClick={() => download.mutate(r)} aria-label={`Download ${r.originalName}`}><Download className="h-4 w-4" /></Button>
                    <Button size="icon" variant="outline" onClick={() => setToDelete(r)} aria-label={`Delete ${r.originalName}`}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {download.isError && <FormError message={errorMessage(download.error)} />}
          <Pagination meta={resumes.data?.meta} onPage={setPage} />
        </SectionCard>
      </div>

      <SectionCard className="mt-6" title="Analysis history" description="Every analysis is saved so you can see how your resume improves.">
        {history.isLoading && <Skeleton className="h-24 w-full" />}
        {history.isError && <ErrorState error={history.error} onRetry={() => history.refetch()} />}
        {history.data && history.data.data.length === 0 && <EmptyState title="No analyses yet" description="Run an analysis on one of your resumes." />}
        {history.data && history.data.data.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Previous resume analyses</caption>
              <thead><tr className="border-b text-xs uppercase text-muted-foreground"><th className="py-2 pr-3 font-medium">Resume</th><th className="py-2 pr-3 font-medium">Target role</th><th className="py-2 pr-3 font-medium">Completeness</th><th className="py-2 pr-3 font-medium">ATS estimate</th><th className="py-2 pr-3 font-medium">Status</th><th className="py-2 pr-3 font-medium">Date</th><th className="py-2"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {history.data.data.map((a) => (
                  <tr key={a.id} className="border-b last:border-0">
                    <td className="py-2 pr-3">{a.resumeName}</td><td className="py-2 pr-3">{careerRoleLabel(a.targetRole)}</td>
                    <td className="py-2 pr-3 tabular-nums">{a.completenessScore ?? '–'}</td><td className="py-2 pr-3 tabular-nums">{a.atsScore ?? '–'}</td>
                    <td className="py-2 pr-3"><Badge variant={a.status === 'completed' ? 'success' : a.status === 'failed' ? 'danger' : 'warning'}>{a.status}</Badge></td>
                    <td className="py-2 pr-3 whitespace-nowrap">{formatDate(a.createdAt)}</td>
                    <td className="py-2 text-right whitespace-nowrap"><Link className="mr-3 text-primary underline" to={`/app/ai/resumes/analyses/${a.id}`}>Open</Link>
                      <button className="text-muted-foreground hover:text-destructive" aria-label={`Delete analysis of ${a.resumeName} from ${formatDate(a.createdAt)}`} onClick={() => setToDeleteAnalysis(a.id)} disabled={a.status === 'queued' || a.status === 'processing'}><Trash2 className="inline h-4 w-4" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination meta={history.data?.meta} onPage={setHistPage} />
      </SectionCard>

      <Dialog open={!!analyzeFor} onOpenChange={(o) => !o && setAnalyzeFor(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Analyze “{analyzeFor?.originalName}”</DialogTitle><DialogDescription>Choose the role you are aiming for so keywords and relevance are scored against it. You can analyze the same resume again for another role.</DialogDescription></DialogHeader>
          <Label htmlFor="analyze-role">Target role</Label>
          <Select id="analyze-role" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="general">General (no specific role)</option>
            {CAREER_ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </Select>
          {!aiReady && <p role="alert" className="mt-3 text-sm text-amber-800">{status.data?.message}</p>}
          {analyze.isError && <FormError message={errorMessage(analyze.error)} />}
          <DialogFooter><Button variant="outline" onClick={() => setAnalyzeFor(null)}>Not now</Button><Button loading={analyze.isPending} disabled={!aiReady} onClick={() => analyzeFor && analyze.mutate({ id: analyzeFor.id, role })}>Start analysis</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader><DialogTitle>{preview?.originalName}</DialogTitle><DialogDescription>This is the plain text CampusX (and most applicant tracking systems) reads from your file. If something looks scrambled or missing here, a parser may struggle with it too.</DialogDescription></DialogHeader>
          {text.isLoading && <Skeleton className="h-48 w-full" />}
          {text.isError && <ErrorState error={text.error} onRetry={() => text.refetch()} />}
          {text.data && (<>
            <div className="mb-3 space-y-1.5 text-sm"><p className="font-medium">Sections detected</p><Chips items={text.data.structure.sectionsDetected} variant="good" empty="No section headings were detected." />
              {text.data.structure.missingSections.length > 0 && <><p className="pt-1 font-medium">Not found</p><Chips items={text.data.structure.missingSections} variant="warn" /></>}</div>
            <pre tabIndex={0} aria-label="Extracted resume text" className="max-h-80 overflow-auto whitespace-pre-wrap rounded-md border bg-secondary p-3 text-xs">{text.data.text}</pre>
          </>)}
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)} title="Delete this resume?" description={`“${toDelete?.originalName ?? ''}”, its analyses and any job matches that used it will be permanently deleted, and the stored file securely erased.`} confirmLabel="Delete resume" destructive loading={del.isPending} onConfirm={() => toDelete && del.mutate(toDelete.id)} />
      <ConfirmDialog open={!!toDeleteAnalysis} onOpenChange={(o) => !o && setToDeleteAnalysis(null)} title="Delete this analysis?" description="This analysis result will be permanently deleted." confirmLabel="Delete analysis" destructive loading={delAnalysis.isPending} onConfirm={() => toDeleteAnalysis && delAnalysis.mutate(toDeleteAnalysis)} />
    </div>
  );
}
