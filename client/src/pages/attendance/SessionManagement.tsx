import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CalendarClock, Lock, LockOpen, Pencil, Plus, Trash2 } from 'lucide-react';
import { DEFAULT_ATTENDANCE_SETTINGS } from '@campusx/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { ConfirmDialog, EmptyState, ErrorState, Field, TableSkeleton } from '@/components/common';
import { errorMessage } from '@/lib/api';
import { attendanceApi, type AttendanceSettings, type SessionRow } from '@/lib/attendance';
import { fmtDateTime, fromLocalInput, toLocalInput } from '@/lib/events';
import { useAttendanceEvent } from './AttendanceLayout';

const PHASE: Record<SessionRow['phase'], { label: string; tone: 'muted' | 'success' | 'default' | 'danger' }> = { upcoming: { label: 'Upcoming', tone: 'muted' }, open: { label: 'Open', tone: 'success' }, ended: { label: 'Ended', tone: 'default' }, closed: { label: 'Closed', tone: 'danger' } };

function SettingsCard({ eventId, editable }: { eventId: string; editable: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['attendance', eventId, 'settings'], queryFn: () => attendanceApi.settings(eventId) });
  const [f, setF] = useState<AttendanceSettings>(DEFAULT_ATTENDANCE_SETTINGS);
  useEffect(() => { if (q.data) setF(q.data); }, [q.data]);
  const save = useMutation({
    mutationFn: () => attendanceApi.updateSettings(eventId, f),
    onSuccess: () => { toast.success('Attendance rules saved'); void qc.invalidateQueries({ queryKey: ['attendance', eventId] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const num = (k: 'checkInOpensMinutesBefore' | 'lateThresholdMinutes' | 'checkOutGraceMinutes') => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: Math.max(0, Math.round(Number(e.target.value) || 0)) }));
  return (
    <Card>
      <CardHeader><CardTitle>Attendance rules</CardTitle><CardDescription>Defaults for every session. A session can override them.</CardDescription></CardHeader>
      <CardContent>
        {q.isLoading ? <TableSkeleton rows={3} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
            <fieldset disabled={!editable} className="grid gap-4 sm:grid-cols-3">
              <Field label="Check-in opens (min before start)" htmlFor="s-open"><Input id="s-open" type="number" min={0} max={1440} value={f.checkInOpensMinutesBefore} onChange={num('checkInOpensMinutesBefore')} /></Field>
              <Field label="Late after (min past start)" htmlFor="s-late"><Input id="s-late" type="number" min={0} max={600} value={f.lateThresholdMinutes} onChange={num('lateThresholdMinutes')} /></Field>
              <Field label="Check-out stays open (min after end)" htmlFor="s-out"><Input id="s-out" type="number" min={0} max={1440} value={f.checkOutGraceMinutes} onChange={num('checkOutGraceMinutes')} /></Field>
            </fieldset>
            <div className="space-y-2">
              <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1 h-4 w-4" checked={f.enabled} disabled={!editable} onChange={(e) => setF((s) => ({ ...s, enabled: e.target.checked }))} /><span><span className="font-medium">QR attendance enabled</span><span className="block text-muted-foreground">Turn off to stop issuing passes and accepting scans.</span></span></label>
              <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1 h-4 w-4" checked={f.requireTeamReady} disabled={!editable} onChange={(e) => setF((s) => ({ ...s, requireTeamReady: e.target.checked }))} /><span><span className="font-medium">Team events: require a ready team</span><span className="block text-muted-foreground">Members of teams below the minimum size cannot check in.</span></span></label>
            </div>
            {editable && <Button type="submit" loading={save.isPending}>Save rules</Button>}
          </form>
        )}
      </CardContent>
    </Card>
  );
}

interface Form { title: string; description: string; location: string; startAt: string; endAt: string; checkInOpensAt: string; checkInClosesAt: string; lateThresholdMinutes: string; checkOutOpensAt: string; checkOutClosesAt: string }
const blank = (start: string, end: string): Form => ({ title: '', description: '', location: '', startAt: toLocalInput(start), endAt: toLocalInput(end), checkInOpensAt: '', checkInClosesAt: '', lateThresholdMinutes: '', checkOutOpensAt: '', checkOutClosesAt: '' });
const fromRow = (s: SessionRow): Form => ({ title: s.title, description: s.description ?? '', location: s.location ?? '', startAt: toLocalInput(s.startAt), endAt: toLocalInput(s.endAt), checkInOpensAt: toLocalInput(s.overrides.checkInOpensAt ?? undefined), checkInClosesAt: toLocalInput(s.overrides.checkInClosesAt ?? undefined), lateThresholdMinutes: s.overrides.lateThresholdMinutes?.toString() ?? '', checkOutOpensAt: toLocalInput(s.overrides.checkOutOpensAt ?? undefined), checkOutClosesAt: toLocalInput(s.overrides.checkOutClosesAt ?? undefined) });

function SessionDialog({ eventId, existing, defaults, onClose }: { eventId: string; existing?: SessionRow; defaults: { start: string; end: string }; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState<Form>(existing ? fromRow(existing) : blank(defaults.start, defaults.end));
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const body = () => {
    const iso = (v: string) => (v ? fromLocalInput(v) : existing ? null : undefined);
    const b: Record<string, unknown> = { title: f.title.trim(), startAt: fromLocalInput(f.startAt), endAt: fromLocalInput(f.endAt), checkInOpensAt: iso(f.checkInOpensAt), checkInClosesAt: iso(f.checkInClosesAt), checkOutOpensAt: iso(f.checkOutOpensAt), checkOutClosesAt: iso(f.checkOutClosesAt), lateThresholdMinutes: f.lateThresholdMinutes === '' ? (existing ? null : undefined) : Number(f.lateThresholdMinutes) };
    if (f.description.trim() || existing) b.description = f.description.trim() || (existing ? null : undefined);
    if (f.location.trim() || existing) b.location = f.location.trim() || (existing ? null : undefined);
    return Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined));
  };
  const save = useMutation({
    mutationFn: () => (existing ? attendanceApi.updateSession(existing.id, body()) : attendanceApi.createSession(eventId, body())),
    onSuccess: () => { toast.success(existing ? 'Session updated' : 'Session added'); void qc.invalidateQueries({ queryKey: ['attendance', eventId] }); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const valid = f.title.trim().length >= 2 && f.startAt && f.endAt;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{existing ? 'Edit session' : 'Add session'}</DialogTitle><DialogDescription>A session is a slot people check in to, such as a day, a talk or a round. It must fall within the event dates.</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <Field label="Title" htmlFor="x-title"><Input id="x-title" value={f.title} onChange={set('title')} maxLength={120} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Starts" htmlFor="x-start"><Input id="x-start" type="datetime-local" value={f.startAt} onChange={set('startAt')} /></Field>
            <Field label="Ends" htmlFor="x-end"><Input id="x-end" type="datetime-local" value={f.endAt} onChange={set('endAt')} /></Field>
          </div>
          <Field label="Location (optional)" htmlFor="x-loc"><Input id="x-loc" value={f.location} onChange={set('location')} maxLength={160} /></Field>
          <Field label="Description (optional)" htmlFor="x-desc"><Textarea id="x-desc" value={f.description} onChange={set('description')} maxLength={500} /></Field>
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-sm font-medium">Override attendance rules for this session</summary>
            <p className="mt-2 text-xs text-muted-foreground">Leave empty to use the event’s rules.</p>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <Field label="Check-in opens" htmlFor="x-ci-o"><Input id="x-ci-o" type="datetime-local" value={f.checkInOpensAt} onChange={set('checkInOpensAt')} /></Field>
              <Field label="Check-in closes" htmlFor="x-ci-c"><Input id="x-ci-c" type="datetime-local" value={f.checkInClosesAt} onChange={set('checkInClosesAt')} /></Field>
              <Field label="Late after (minutes)" htmlFor="x-late"><Input id="x-late" type="number" min={0} max={600} value={f.lateThresholdMinutes} onChange={set('lateThresholdMinutes')} /></Field>
              <span className="hidden sm:block" />
              <Field label="Check-out opens" htmlFor="x-co-o"><Input id="x-co-o" type="datetime-local" value={f.checkOutOpensAt} onChange={set('checkOutOpensAt')} /></Field>
              <Field label="Check-out closes" htmlFor="x-co-c"><Input id="x-co-c" type="datetime-local" value={f.checkOutClosesAt} onChange={set('checkOutClosesAt')} /></Field>
            </div>
          </details>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!valid} onClick={() => save.mutate()}>{existing ? 'Save changes' : 'Add session'}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function SessionManagement() {
  const event = useAttendanceEvent();
  const qc = useQueryClient();
  const [dlg, setDlg] = useState<{ existing?: SessionRow } | null>(null);
  const [del, setDel] = useState<SessionRow | null>(null);
  const q = useQuery({ queryKey: ['attendance', event.id, 'sessions'], queryFn: () => attendanceApi.sessions(event.id) });
  const editable = ['approved', 'published', 'registration_open', 'ongoing', 'completed'].includes(event.status);
  const refresh = () => qc.invalidateQueries({ queryKey: ['attendance', event.id] });
  const toggle = useMutation({
    mutationFn: (s: SessionRow) => attendanceApi.updateSession(s.id, { status: s.status === 'closed' ? 'scheduled' : 'closed' }),
    onSuccess: (s) => { toast.success(s.status === 'closed' ? 'Session closed. No more check-ins.' : 'Session reopened'); void refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (s: SessionRow) => attendanceApi.deleteSession(s.id),
    onSuccess: () => { toast.success('Session deleted'); setDel(null); void refresh(); },
    onError: (e) => { toast.error(errorMessage(e)); setDel(null); },
  });

  return (
    <div className="space-y-6">
      <SettingsCard eventId={event.id} editable={editable} />
      <Card>
        <CardHeader className="flex-row items-center justify-between gap-3">
          <div><CardTitle>Sessions</CardTitle><CardDescription>One-day events use a single automatic session. Add more for multi-day events or several talks.</CardDescription></div>
          {editable && <Button size="sm" onClick={() => setDlg({})}><Plus className="h-4 w-4" /> Add session</Button>}
        </CardHeader>
        {q.isLoading ? <TableSkeleton rows={3} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.length === 0 ? <EmptyState title="No sessions yet" /> : (
          <ul className="divide-y border-t">
            {q.data!.map((s) => (
              <li key={s.id} className="flex flex-col gap-3 p-5 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2"><p className="font-medium">{s.title}</p><Badge variant={PHASE[s.phase].tone}>{PHASE[s.phase].label}</Badge>{s.isDefault && <Badge variant="muted">Automatic</Badge>}<Badge variant="muted">Day {s.dayNumber}</Badge></div>
                  <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground"><CalendarClock className="h-4 w-4" aria-hidden />{fmtDateTime(s.startAt)} → {fmtDateTime(s.endAt)}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Check-in {fmtDateTime(s.windows.checkInOpensAt)} – {fmtDateTime(s.windows.checkInClosesAt)} · late after {fmtDateTime(s.windows.lateAfter)} · {s.recordCount} record{s.recordCount === 1 ? '' : 's'}</p>
                </div>
                {editable && (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => setDlg({ existing: s })}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                    <Button size="sm" variant="outline" loading={toggle.isPending && toggle.variables?.id === s.id} onClick={() => toggle.mutate(s)}>{s.status === 'closed' ? <><LockOpen className="h-3.5 w-3.5" /> Reopen</> : <><Lock className="h-3.5 w-3.5" /> Close</>}</Button>
                    <Button size="sm" variant="ghost" disabled={s.recordCount > 0} title={s.recordCount > 0 ? 'Has attendance records. Close it instead.' : undefined} onClick={() => setDel(s)}><Trash2 className="h-3.5 w-3.5" /><span className="sr-only">Delete {s.title}</span></Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {dlg && <SessionDialog eventId={event.id} existing={dlg.existing} defaults={{ start: event.startAt, end: event.endAt }} onClose={() => setDlg(null)} />}
      {del && <ConfirmDialog open onOpenChange={(o) => !o && setDel(null)} title="Delete this session?" description={`“${del.title}” has no attendance records and will be removed.`} confirmLabel="Delete" destructive loading={remove.isPending} onConfirm={() => remove.mutate(del)} />}
    </div>
  );
}
