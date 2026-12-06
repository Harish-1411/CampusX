import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowLeft, Download, History, KeyRound, ShieldOff } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ConfirmDialog, ErrorState } from '@/components/common';
import { CorrectionDialog, ManualActionDialog, type CorrectionTarget } from '@/components/attendance/dialogs';
import { StateBadge } from '@/components/attendance/StateBadge';
import { errorMessage } from '@/lib/api';
import { attendanceApi, browserTz } from '@/lib/attendance';
import { fmtDateTime } from '@/lib/events';
import { useAttendanceEvent } from './AttendanceLayout';

const ACTION_LABEL: Record<string, string> = { manual_check_in: 'Manual check-in', manual_check_out: 'Manual check-out', correction: 'Correction', scan_over_absent: 'Scanned after being marked absent' };

export default function AttendanceDetails() {
  const event = useAttendanceEvent();
  const { registrationId = '' } = useParams();
  const qc = useQueryClient();
  const [correct, setCorrect] = useState<CorrectionTarget | null>(null);
  const [manual, setManual] = useState<{ sessionId: string } | null>(null);
  const [dialog, setDialog] = useState<'regen' | 'revoke' | null>(null);
  const q = useQuery({ queryKey: ['attendance', event.id, 'detail', registrationId], queryFn: () => attendanceApi.detail(event.id, registrationId) });
  const sessions = useQuery({ queryKey: ['attendance', event.id, 'sessions'], queryFn: () => attendanceApi.sessions(event.id) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['attendance', event.id] });

  const regen = useMutation({
    mutationFn: (reason?: string) => attendanceApi.issuePass(event.id, { registrationId, ...(reason ? { reason } : {}) }),
    onSuccess: () => { toast.success('A new pass was issued. The old QR code no longer works.'); setDialog(null); void refresh(); },
    onError: (e) => { toast.error(errorMessage(e)); setDialog(null); },
  });
  const revoke = useMutation({
    mutationFn: (reason?: string) => attendanceApi.revokePass(q.data!.pass!.id, reason ?? ''),
    onSuccess: () => { toast.success('Pass revoked'); setDialog(null); void refresh(); },
    onError: (e) => { toast.error(errorMessage(e)); setDialog(null); },
  });
  const pdf = useMutation({ mutationFn: () => attendanceApi.download(event.id, { type: 'student', format: 'pdf', registrationId, tz: browserTz() }), onError: (e) => toast.error(errorMessage(e)) });

  if (q.isLoading) return <div className="space-y-4"><Skeleton className="h-32" /><Skeleton className="h-64" /></div>;
  if (q.isError) return <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card>;
  const d = q.data!;
  const editable = ['ongoing', 'completed'].includes(event.status);

  return (
    <div className="space-y-6">
      <Button asChild variant="ghost" size="sm"><Link to=".."  relative="path"><ArrowLeft className="h-4 w-4" /> All attendees</Link></Button>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Card className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h2 className="font-display text-xl font-semibold">{d.student.name}</h2><p className="text-sm text-muted-foreground">{[d.student.rollNumber, d.student.department, d.student.college].filter(Boolean).join(' · ')}</p><p className="text-sm text-muted-foreground">{d.student.email}</p></div>
            <div className="text-right"><p className="font-display text-3xl font-semibold tabular-nums">{d.percentage}%</p><p className="text-xs text-muted-foreground">{d.attended} of {d.held} sessions</p></div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2"><Button variant="outline" size="sm" loading={pdf.isPending} onClick={() => pdf.mutate()}><Download className="h-4 w-4" /> Student report (PDF)</Button></div>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between"><h3 className="font-display text-base font-semibold">QR pass</h3>{d.pass ? <Badge variant={d.pass.status === 'active' ? 'success' : 'danger'}>{d.pass.status === 'active' ? 'Active' : 'Revoked'}</Badge> : <Badge variant="muted">Not issued</Badge>}</div>
          {d.pass ? (
            <dl className="mt-3 space-y-1 text-sm">
              <div className="flex justify-between"><dt className="text-muted-foreground">Pass code</dt><dd className="font-mono">{d.pass.passCode}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Version</dt><dd>{d.pass.version}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Expires</dt><dd>{fmtDateTime(d.pass.expiresAt)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Last scanned</dt><dd>{d.pass.lastScannedAt ? fmtDateTime(d.pass.lastScannedAt) : 'Never'}</dd></div>
              {d.pass.revokeReason && <p className="pt-1 text-xs text-muted-foreground">Reason: {d.pass.revokeReason}</p>}
            </dl>
          ) : <p className="mt-3 text-sm text-muted-foreground">The student has not opened their pass yet. You can issue one now.</p>}
          {d.registration.status === 'confirmed' && (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setDialog('regen')}><KeyRound className="h-4 w-4" /> {d.pass ? 'Regenerate' : 'Issue pass'}</Button>
              {d.pass?.status === 'active' && <Button size="sm" variant="outline" onClick={() => setDialog('revoke')}><ShieldOff className="h-4 w-4" /> Revoke</Button>}
            </div>
          )}
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Session attendance</CardTitle></CardHeader>
        <CardContent>
          <ul className="space-y-5">
            {d.sessions.map((s) => (
              <li key={s.session.id} className="rounded-lg border p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><p className="font-medium">{s.session.title}</p><p className="text-xs text-muted-foreground">{fmtDateTime(s.session.startAt)}</p></div>
                  <StateBadge state={s.state} late={s.isLate} manual={s.manuallyUpdated} />
                </div>
                <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
                  <div><dt className="text-xs text-muted-foreground">Checked in</dt><dd>{s.checkedInAt ? fmtDateTime(s.checkedInAt) : '—'}{s.lateByMinutes ? <span className="text-xs text-amber-700"> ({s.lateByMinutes} min late)</span> : null}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">Checked out</dt><dd>{s.checkedOutAt ? fmtDateTime(s.checkedOutAt) : '—'}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">Method</dt><dd className="capitalize">{s.method ?? '—'}</dd></div>
                </dl>
                {editable && d.registration.status === 'confirmed' && (
                  <div className="mt-3">
                    {s.attendanceId
                      ? <Button size="sm" variant="outline" onClick={() => setCorrect({ attendanceId: s.attendanceId!, name: d.student.name, sessionTitle: s.session.title, status: s.status, checkedInAt: s.checkedInAt, checkedOutAt: s.checkedOutAt })}>Correct attendance</Button>
                      : event.status === 'ongoing' && <Button size="sm" variant="outline" onClick={() => setManual({ sessionId: s.session.id })}>Check in manually</Button>}
                  </div>
                )}
                {s.corrections.length > 0 && (
                  <div className="mt-4 border-t pt-3">
                    <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><History className="h-3.5 w-3.5" aria-hidden /> Change history</p>
                    <ol className="space-y-2 text-sm">
                      {s.corrections.map((c, i) => (
                        <li key={i} className="rounded-md bg-secondary/60 p-2.5"><p><span className="font-medium">{ACTION_LABEL[c.action] ?? c.action}</span> by {c.by} · <time className="text-xs text-muted-foreground">{fmtDateTime(c.at)}</time></p><p className="text-muted-foreground">“{c.reason}”</p></li>
                      ))}
                    </ol>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      {correct && <CorrectionDialog eventId={event.id} target={correct} onClose={() => setCorrect(null)} />}
      {manual && sessions.data && <ManualActionDialog eventId={event.id} mode="check_in" person={{ registrationId, name: d.student.name }} sessions={sessions.data} defaultSessionId={manual.sessionId} onClose={() => setManual(null)} />}
      <ConfirmDialog open={dialog === 'regen'} onOpenChange={(o) => !o && setDialog(null)} title={d.pass ? 'Regenerate this pass?' : 'Issue a pass?'} description={d.pass ? 'A new QR code is created and the current one stops working immediately. Use this if a screenshot was shared.' : 'A QR pass is created for this participant.'} confirmLabel={d.pass ? 'Regenerate' : 'Issue pass'} reasonLabel="Reason (optional)" loading={regen.isPending} onConfirm={(r) => regen.mutate(r)} />
      <ConfirmDialog open={dialog === 'revoke'} onOpenChange={(o) => !o && setDialog(null)} title="Revoke this pass?" description="The QR code stops working immediately. The student cannot get it back; you can issue a new pass later." confirmLabel="Revoke pass" destructive reasonLabel="Reason (required)" reasonRequired loading={revoke.isPending} onConfirm={(r) => revoke.mutate(r)} />
    </div>
  );
}
