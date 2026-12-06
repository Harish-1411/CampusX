import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowLeft, CalendarDays, Download, MapPin, ShieldAlert, Sun } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, PageHeader } from '@/components/common';
import { QrCanvas } from '@/components/attendance/QrCanvas';
import { errorMessage, saveBlob } from '@/lib/api';
import { attendanceApi } from '@/lib/attendance';
import { fmtRange, fmtDateTime } from '@/lib/events';

export default function MyQrPass() {
  const { eventId = '' } = useParams();
  const qc = useQueryClient();
  const canvas = useRef<HTMLCanvasElement>(null);
  const q = useQuery({ queryKey: ['my-pass', eventId], queryFn: () => attendanceApi.myPass(eventId) });
  const issue = useMutation({
    mutationFn: () => attendanceApi.issuePass(eventId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['my-pass', eventId] }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const d = q.data;
  // The first visit creates the pass for the caller's own confirmed registration (idempotent on the server).
  const needsIssue = !!d && d.eligible && !d.pass && !issue.isPending && !issue.isError && !issue.isSuccess;
  useEffect(() => { if (needsIssue) issue.mutate(); }, [needsIssue]); // eslint-disable-line react-hooks/exhaustive-deps

  const download = async () => {
    if (!d?.pass?.token) return;
    const url = await QRCode.toDataURL(d.pass.token, { width: 900, margin: 4, errorCorrectionLevel: 'M' });
    const blob = await (await fetch(url)).blob();
    saveBlob(blob, `campusx-pass-${d.event.slug}.png`);
  };

  const back = <Button asChild variant="outline"><Link to="/app/attendance"><ArrowLeft className="h-4 w-4" /> My attendance</Link></Button>;
  if (q.isLoading || needsIssue || issue.isPending) return <><PageHeader title="My QR pass" /><Card className="mx-auto max-w-md space-y-4 p-6" aria-busy="true"><Skeleton className="h-6 w-2/3" /><Skeleton className="mx-auto h-64 w-64" /><Skeleton className="h-16" /></Card></>;
  if (q.isError) return <><PageHeader title="My QR pass" actions={back} /><Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card></>;
  const p = d!.pass;

  return (
    <>
      <PageHeader title="My QR pass" description="Show this code at the entrance. Each scan records your attendance." actions={back} />
      {!d!.eligible && !p ? (
        <Card><EmptyState title="No pass available" description={d!.registration.status !== 'confirmed' ? `Your registration is ${d!.registration.status}. Only confirmed registrations receive a pass.` : 'Passes are available while the event is open for registration or ongoing.'} action={<Button asChild><Link to="/app/registrations">My registrations</Link></Button>} /></Card>
      ) : !p ? (
        <Card><ErrorState error={issue.error ?? new Error('Your pass could not be created.')} onRetry={() => issue.mutate()} /></Card>
      ) : (
        <Card className="mx-auto max-w-md overflow-hidden">
          <div className="bg-navy p-5 text-white">
            <p className="text-xs uppercase tracking-wide text-slate-300">{d!.event.organizer ?? 'CampusX'}</p>
            <h2 className="mt-1 font-display text-xl font-semibold leading-snug">{d!.event.title}</h2>
            <p className="mt-2 flex items-center gap-1.5 text-sm text-slate-200"><CalendarDays className="h-4 w-4 shrink-0" aria-hidden />{fmtRange(d!.event.startAt, d!.event.endAt)}</p>
            {d!.event.venueName && <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-200"><MapPin className="h-4 w-4 shrink-0" aria-hidden />{d!.event.venueName}</p>}
          </div>
          <div className="space-y-5 p-6">
            {p.status === 'active' && p.token ? (
              <div className="flex justify-center rounded-xl border bg-white p-2"><QrCanvas value={p.token} size={260} canvasRef={canvas} label={`QR pass for ${d!.event.title}`} /></div>
            ) : (
              <div role="alert" className="flex flex-col items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-8 text-center text-red-900"><ShieldAlert className="h-9 w-9" aria-hidden /><p className="font-medium">This pass has been revoked</p><p className="text-sm">{p.revokeReason ? `Reason: ${p.revokeReason}. ` : ''}Contact the organizers if you think this is a mistake.</p></div>
            )}
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Name</dt><dd className="text-right font-medium">{d!.student.name}</dd></div>
              {d!.student.college && <div className="flex justify-between gap-3"><dt className="text-muted-foreground">College</dt><dd className="text-right">{d!.student.college}</dd></div>}
              <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Registration ID</dt><dd className="font-mono font-medium" data-testid="pass-code">{p.passCodeDisplay}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Registration</dt><dd><Badge variant={d!.registration.status === 'confirmed' ? 'success' : 'warning'} className="capitalize">{d!.registration.status}</Badge></dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Valid until</dt><dd>{fmtDateTime(p.expiresAt)}</dd></div>
            </dl>
            {p.status === 'active' && p.token && (
              <>
                <Button className="w-full" onClick={download}><Download className="h-4 w-4" /> Download QR code</Button>
                <p className="flex items-start gap-2 text-xs text-muted-foreground"><Sun className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />Turn your screen brightness up at the gate. Don’t share this code: anyone who scans it first is checked in as you.</p>
              </>
            )}
          </div>
        </Card>
      )}
    </>
  );
}
