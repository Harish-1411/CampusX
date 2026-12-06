import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Copy, Download, Eye, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState, ErrorState, PageHeader, Pagination, TableSkeleton } from '@/components/common';
import { CertificatePreview } from '@/components/certificates/CertificatePreview';
import { errorMessage } from '@/lib/api';
import { certificatesApi, type CertificateRow } from '@/lib/certificates';
import { cn, formatDate } from '@/lib/utils';

export default function MyCertificates() {
  const [status, setStatus] = useState<'' | 'valid' | 'revoked'>('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<CertificateRow | null>(null);
  const q = useQuery({ queryKey: ['my-certificates', status, page], queryFn: () => certificatesApi.mine({ status: status || undefined, page, limit: 10 }) });
  const dl = useMutation({
    mutationFn: (id: string) => certificatesApi.download(id),
    onSuccess: (name) => toast.success(`Downloaded ${name}`),
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <>
      <PageHeader title="My certificates" description="Certificates you have earned. Anyone can check one is genuine with its verification link or QR code." />
      <div className="mb-4 flex gap-1 border-b" role="tablist" aria-label="Certificate status">
        {([['', 'All'], ['valid', 'Valid'], ['revoked', 'Revoked']] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={status === k} onClick={() => { setStatus(k); setPage(1); }} className={cn('-mb-px border-b-2 px-4 py-2 text-sm font-medium', status === k ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}>{l}</button>
        ))}
      </div>
      <Card>
        {q.isLoading ? <TableSkeleton rows={3} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.data.length === 0 ? (
          <EmptyState title="No certificates yet" description="Attend events and, once an organiser issues certificates, they will appear here." />
        ) : (
          <>
            <ul className="divide-y">
              {q.data!.data.map((c) => (
                <li key={c.id} className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-display text-base font-semibold">{c.title}</p>
                    <p className="text-sm text-muted-foreground">{c.eventName} · {c.collegeName}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                      <Badge variant={c.status === 'valid' ? 'success' : 'danger'}>{c.status === 'valid' ? 'Valid' : 'Revoked'}</Badge>
                      <Badge variant="muted">{c.typeLabel}</Badge>
                      <span className="text-muted-foreground">No. {c.certificateNumber} · Issued {formatDate(c.issuedAt)}</span>
                    </div>
                    {c.status === 'revoked' && <p className="mt-1 text-xs text-red-700">This certificate is no longer valid{c.revokedAt ? ` (revoked ${formatDate(c.revokedAt)})` : ''}. Contact your college if you think this is a mistake.</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={() => setOpen(c)} aria-label={`Preview ${c.title} for ${c.eventName}`}><Eye className="h-4 w-4" /> Preview</Button>
                    {c.status === 'valid' && <Button size="sm" loading={dl.isPending && dl.variables === c.id} onClick={() => dl.mutate(c.id)} aria-label={`Download PDF of ${c.title} for ${c.eventName}`}><Download className="h-4 w-4" /> Download PDF</Button>}
                  </div>
                </li>
              ))}
            </ul>
            <Pagination meta={q.data!.meta} onPage={setPage} />
          </>
        )}
      </Card>
      <PreviewDialog cert={open} onClose={() => setOpen(null)} onDownload={(id) => dl.mutate(id)} downloading={dl.isPending} />
    </>
  );
}

function PreviewDialog({ cert, onClose, onDownload, downloading }: { cert: CertificateRow | null; onClose: () => void; onDownload: (id: string) => void; downloading: boolean }) {
  const q = useQuery({ queryKey: ['certificate', cert?.id], queryFn: () => certificatesApi.get(cert!.id), enabled: !!cert });
  const d = q.data;
  const copy = async () => { if (d) { try { await navigator.clipboard.writeText(d.verifyUrl); toast.success('Verification link copied'); } catch { toast.error('Could not copy. Select the link and copy it manually.'); } } };
  return (
    <Dialog open={!!cert} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-4xl">
        <DialogHeader><DialogTitle>{cert?.title ?? 'Certificate'}</DialogTitle><DialogDescription>{cert?.eventName}</DialogDescription></DialogHeader>
        {q.isLoading ? <div className="h-64 animate-pulse rounded-md bg-secondary" role="status" aria-label="Loading certificate" /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : d && (
          <div className="space-y-4">
            <CertificatePreview data={{ title: d.title, recipientName: d.recipientName, collegeName: d.collegeName, bodyText: d.bodyText ?? '', typeLabel: d.typeLabel, certificateNumber: d.certificateNumber, verifyUrl: d.status === 'valid' ? d.verifyUrl : null, issuedAt: d.issuedAt, accentColor: d.accentColor, signatoryName: d.signatoryName, signatoryTitle: d.signatoryTitle, revoked: d.status === 'revoked' }} />
            {d.status === 'valid' && (
              <div className="flex flex-col gap-2 rounded-md border bg-secondary/40 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                <p className="flex min-w-0 items-center gap-2"><ShieldCheck className="h-4 w-4 shrink-0 text-green-700" aria-hidden /><span className="min-w-0 break-all">{d.verifyUrl}</span></p>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={copy}><Copy className="h-4 w-4" /> Copy link</Button>
                  <Button size="sm" loading={downloading} onClick={() => onDownload(d.id)}><Download className="h-4 w-4" /> Download PDF</Button>
                </div>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
