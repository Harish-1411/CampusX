import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Ban, Download, Eye, History, RefreshCw, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { EmptyState, ErrorState, PageHeader, Pagination, StatCard, TableSkeleton } from '@/components/common';
import { CertificatePreview } from '@/components/certificates/CertificatePreview';
import { ReasonDialog } from '@/components/certificates/ReasonDialog';
import { useAuth } from '@/features/auth/AuthContext';
import { errorMessage } from '@/lib/api';
import { certificatesApi, type CertificateRow } from '@/lib/certificates';
import { formatDate } from '@/lib/utils';

type Action = { kind: 'revoke' | 'reissue'; cert: CertificateRow };

/** Staff view of issued certificates: search, filter, preview, revoke and (administrators only) reissue. */
export default function ManageCertificates() {
  const { user } = useAuth();
  const canAct = user?.role === 'college_admin' || user?.role === 'organizer';
  const isAdmin = user?.role === 'college_admin';
  const qc = useQueryClient();
  const [filters, setFilters] = useState({ q: '', status: '', type: '' });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const [action, setAction] = useState<Action | null>(null);
  const [view, setView] = useState<CertificateRow | null>(null);

  const list = useQuery({ queryKey: ['certificates', applied, page], queryFn: () => certificatesApi.list({ q: applied.q || undefined, status: applied.status || undefined, type: applied.type || undefined, page, limit: 15 }) });
  const report = useQuery({ queryKey: ['certificate-report'], queryFn: () => certificatesApi.report() });

  const done = () => { qc.invalidateQueries({ queryKey: ['certificates'] }); qc.invalidateQueries({ queryKey: ['certificate-report'] }); setAction(null); };
  const act = useMutation({
    mutationFn: ({ a, reason }: { a: Action; reason: string }) => (a.kind === 'revoke' ? certificatesApi.revoke(a.cert.id, reason) : certificatesApi.reissue(a.cert.id, reason)),
    onSuccess: (_d, v) => { toast.success(v.a.kind === 'revoke' ? 'Certificate revoked. The student has been notified.' : 'Certificate reissued with a new number and verification code.'); done(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const dl = useMutation({ mutationFn: (id: string) => certificatesApi.download(id), onSuccess: (n) => toast.success(`Downloaded ${n}`), onError: (e) => toast.error(errorMessage(e)) });

  const r = report.data;
  return (
    <>
      <PageHeader title="Issued certificates" description="Search, review and manage certificates issued by your college. Issue new ones from an event’s Certificates tab."
        actions={user?.role !== 'organizer' ? <Button asChild variant="outline"><Link to="/app/audit?actionPrefix=certificate."><History className="h-4 w-4" /> Audit trail</Link></Button> : undefined} />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Certificate summary">
        <StatCard label="Valid" value={r ? r.totals.valid : '—'} />
        <StatCard label="Revoked" value={r ? r.totals.revoked : '—'} />
        <StatCard label="Issued, last 30 days" value={r ? r.last30Days.reduce((n, d) => n + d.count, 0) : '—'} />
        <StatCard label="PDF generation failed" value={r ? r.totals.generationFailed : '—'} hint={r && r.totals.generationFailed > 0 ? 'Download retries generation' : undefined} />
      </div>
      <Card className="mb-4 p-4">
        <form className="grid gap-3 sm:grid-cols-[1fr_10rem_10rem_auto]" onSubmit={(e) => { e.preventDefault(); setApplied(filters); setPage(1); }} role="search" aria-label="Search certificates">
          <Input aria-label="Search by holder, event or certificate number" placeholder="Holder, event or certificate number" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
          <Select aria-label="Status" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}><option value="">Any status</option><option value="valid">Valid</option><option value="revoked">Revoked</option></Select>
          <Select aria-label="Type" value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })}><option value="">Any type</option><option value="participation">Participation</option><option value="completion">Completion</option></Select>
          <Button type="submit"><Search className="h-4 w-4" /> Search</Button>
        </form>
      </Card>
      <Card>
        {list.isLoading ? <TableSkeleton /> : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : list.data!.data.length === 0 ? (
          <EmptyState title="No certificates found" description={applied.q || applied.status || applied.type ? 'Try different filters.' : 'Open an event and use its Certificates tab to issue certificates.'} />
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <THead><TR><TH>Number</TH><TH>Holder</TH><TH>Event</TH><TH>Type</TH><TH>Issued</TH><TH>Status</TH><TH><span className="sr-only">Actions</span></TH></TR></THead>
                <TBody>
                  {list.data!.data.map((c) => (
                    <TR key={c.id}>
                      <TD className="whitespace-nowrap font-mono text-xs">{c.certificateNumber}</TD>
                      <TD className="font-medium">{c.recipientName}</TD>
                      <TD>{c.eventName}</TD>
                      <TD>{c.typeLabel}{c.version > 1 && <span className="ml-1 text-xs text-muted-foreground">v{c.version}</span>}</TD>
                      <TD className="whitespace-nowrap">{formatDate(c.issuedAt)}</TD>
                      <TD><Badge variant={c.status === 'valid' ? 'success' : 'danger'}>{c.status === 'valid' ? 'Valid' : 'Revoked'}</Badge>{c.generation.status === 'failed' && <Badge className="ml-1" variant="warning">PDF failed</Badge>}</TD>
                      <TD>
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="ghost" onClick={() => setView(c)} aria-label={`View certificate ${c.certificateNumber}`}><Eye className="h-4 w-4" /></Button>
                          {c.status === 'valid' && <Button size="sm" variant="ghost" onClick={() => dl.mutate(c.id)} aria-label={`Download certificate ${c.certificateNumber}`}><Download className="h-4 w-4" /></Button>}
                          {canAct && c.status === 'valid' && <Button size="sm" variant="ghost" onClick={() => setAction({ kind: 'revoke', cert: c })} aria-label={`Revoke certificate ${c.certificateNumber}`}><Ban className="h-4 w-4 text-destructive" /></Button>}
                          {isAdmin && <Button size="sm" variant="ghost" onClick={() => setAction({ kind: 'reissue', cert: c })} aria-label={`Reissue certificate ${c.certificateNumber}`}><RefreshCw className="h-4 w-4" /></Button>}
                        </div>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
            <Pagination meta={list.data!.meta} onPage={setPage} />
          </>
        )}
      </Card>

      <ReasonDialog
        open={!!action} onOpenChange={(o) => { if (!o) setAction(null); }} loading={act.isPending} destructive={action?.kind === 'revoke'}
        title={action?.kind === 'revoke' ? 'Revoke certificate' : 'Reissue certificate'}
        description={action?.kind === 'revoke'
          ? `Certificate ${action?.cert.certificateNumber} will stop verifying as valid straight away and the holder will be notified.`
          : `Certificate ${action?.cert.certificateNumber} will be revoked and replaced by a new one (new number and verification code) with the holder’s current name.`}
        confirmLabel={action?.kind === 'revoke' ? 'Revoke certificate' : 'Reissue certificate'}
        onConfirm={(reason) => action && act.mutate({ a: action, reason })}
      />
      <DetailDialog cert={view} onClose={() => setView(null)} />
    </>
  );
}

function DetailDialog({ cert, onClose }: { cert: CertificateRow | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ['certificate', cert?.id], queryFn: () => certificatesApi.get(cert!.id), enabled: !!cert });
  const d = q.data;
  return (
    <Dialog open={!!cert} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-4xl">
        <DialogHeader><DialogTitle>Certificate {cert?.certificateNumber}</DialogTitle><DialogDescription>{cert?.recipientName} · {cert?.eventName}</DialogDescription></DialogHeader>
        {q.isLoading ? <div role="status" aria-label="Loading certificate" className="h-64 animate-pulse rounded-md bg-secondary" /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : d && (
          <div className="space-y-4">
            <CertificatePreview data={{ title: d.title, recipientName: d.recipientName, collegeName: d.collegeName, bodyText: d.bodyText ?? '', typeLabel: d.typeLabel, certificateNumber: d.certificateNumber, verifyUrl: d.status === 'valid' ? d.verifyUrl : null, issuedAt: d.issuedAt, accentColor: d.accentColor, signatoryName: d.signatoryName, signatoryTitle: d.signatoryTitle, revoked: d.status === 'revoked' }} />
            {d.basis && <p className="text-sm text-muted-foreground">Issued on verified attendance: {d.basis.attendedSessions ?? 0} of {d.basis.totalSessions ?? 0} sessions ({d.basis.attendancePercent ?? 0}%).</p>}
            {d.status === 'revoked' && d.revokeReason && <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900"><strong>Revoked:</strong> {d.revokeReason}</p>}
            {d.history && d.history.length > 0 && (
              <div><h3 className="mb-1 text-sm font-semibold">History</h3>
                <ul className="space-y-1 text-sm text-muted-foreground">{d.history.map((h, i) => <li key={i}>{formatDate(h.at)} — {h.action}{h.note ? `: ${h.note}` : ''}</li>)}</ul></div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
