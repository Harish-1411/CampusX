import { useCallback, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LogIn, LogOut, Play, Radio, Search, Volume2, VolumeX, WifiOff } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { ConfirmDialog } from '@/components/common';
import { CameraScanner } from '@/components/attendance/CameraScanner';
import { ManualActionDialog } from '@/components/attendance/dialogs';
import { REJECTION_COPY, ScanFeedback, type Feedback } from '@/components/attendance/ScanFeedback';
import { StateBadge } from '@/components/attendance/StateBadge';
import { useAttendanceLive } from '@/hooks/useAttendanceLive';
import { ApiError, errorMessage } from '@/lib/api';
import { attendanceApi } from '@/lib/attendance';
import { fmtTime } from '@/lib/events';
import { cn } from '@/lib/utils';
import { eventsApi } from '@/services';
import { useAttendanceEvent } from './AttendanceLayout';

const SOFT = new Set(['DUPLICATE_CHECK_IN', 'ALREADY_CHECKED_OUT', 'NOT_CHECKED_IN']);
const newScanId = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : `${Date.now()}${Math.random().toString(36).slice(2)}`);

function beep(ok: boolean) {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx(); const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = ok ? 880 : 220; g.gain.value = 0.08; o.connect(g); g.connect(ctx.destination); o.start();
    setTimeout(() => { o.stop(); void ctx.close(); }, ok ? 120 : 320);
  } catch { /* audio is a nicety */ }
}

export default function ScannerPage() {
  const event = useAttendanceEvent();
  const qc = useQueryClient();
  const [mode, setMode] = useState<'check_in' | 'check_out'>('check_in');
  const [sessionId, setSessionId] = useState('');
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [sound, setSound] = useState(true);
  const [startOpen, setStartOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [manual, setManual] = useState<{ registrationId: string; name: string; mode: 'check_in' | 'check_out' } | null>(null);
  const soundRef = useRef(sound); soundRef.current = sound;

  const { connected, liveRefetch } = useAttendanceLive(event.id);
  const sessions = useQuery({ queryKey: ['attendance', event.id, 'sessions'], queryFn: () => attendanceApi.sessions(event.id) });
  const summary = useQuery({ queryKey: ['attendance', event.id, 'summary', sessionId], queryFn: () => attendanceApi.summary(event.id, { sessionId: sessionId || undefined }), refetchInterval: liveRefetch });
  const found = useQuery({ queryKey: ['attendance', event.id, 'lookup', submitted, sessionId], queryFn: () => attendanceApi.lookup(event.id, submitted, sessionId || undefined), enabled: submitted.length >= 2 });

  const scan = useMutation({
    mutationFn: (token: string) => attendanceApi.scan(event.id, { token, mode, sessionId: sessionId || undefined, clientScanId: newScanId() }),
    onSuccess: (r) => {
      setFeedback({ kind: 'success', mode: r.mode, attendee: r.attendee, session: r.session.title, late: r.record.isLate, replayed: !!r.replayed, at: Date.now() });
      if (soundRef.current) beep(true);
      navigator.vibrate?.(60);
      void qc.invalidateQueries({ queryKey: ['attendance', event.id] });
    },
    onError: (e) => {
      const api = e instanceof ApiError ? e : null;
      const code = api?.code ?? 'ERROR';
      const attendee = api?.details?.attendee;
      const needsSession = code === 'SESSION_REQUIRED';
      setFeedback({ kind: SOFT.has(code) ? 'warning' : 'error', code, title: REJECTION_COPY[code] ?? 'Scan failed', message: needsSession ? 'More than one session is open. Pick the session above, then scan again.' : api ? (code === 'DUPLICATE_CHECK_IN' && api.details?.record?.checkedInAt ? `First checked in at ${fmtTime(api.details.record.checkedInAt)}.` : api.message) : errorMessage(e), attendee, at: Date.now() });
      if (soundRef.current) beep(false);
      navigator.vibrate?.([80, 60, 80]);
    },
  });

  const onDecode = useCallback((text: string) => { if (!scan.isPending) scan.mutate(text.trim()); }, [scan]);

  const start = useMutation({
    mutationFn: () => eventsApi.transition(event.id, 'start'),
    onSuccess: () => { toast.success('Event is now ongoing. Check-in is open.'); setStartOpen(false); void qc.invalidateQueries({ queryKey: ['event', event.id] }); void qc.invalidateQueries({ queryKey: ['attendance', event.id] }); },
    onError: (e) => { toast.error(errorMessage(e)); setStartOpen(false); },
  });

  const t = summary.data?.totals;
  const pct = t?.percentage ?? 0;
  const canStart = ['published', 'registration_open'].includes(event.status);
  const closed = event.status !== 'ongoing';

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        {closed && (
          <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
            <p className="font-medium">{canStart ? 'The event has not started, so check-in is closed.' : 'Scanning is only available while the event is ongoing.'}</p>
            {canStart && <Button size="sm" className="mt-3" onClick={() => setStartOpen(true)}><Play className="h-4 w-4" /> Mark event as ongoing</Button>}
          </div>
        )}

        <div role="group" aria-label="Scan mode" className="grid grid-cols-2 gap-2">
          {([['check_in', 'Check in', LogIn], ['check_out', 'Check out', LogOut]] as const).map(([m, label, Icon]) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}
              className={cn('flex h-14 items-center justify-center gap-2 rounded-xl border-2 text-base font-semibold transition-colors', mode === m ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card hover:bg-secondary')}>
              <Icon className="h-5 w-5" aria-hidden /> {label}
            </button>
          ))}
        </div>

        {sessions.data && sessions.data.length > 1 && (
          <Select aria-label="Session to scan for" value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
            <option value="">Automatic (the session that is open now)</option>
            {sessions.data.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </Select>
        )}

        <CameraScanner onDecode={onDecode} busy={scan.isPending} />

        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <Badge variant={connected ? 'success' : 'warning'} className="gap-1.5">{connected ? <Radio className="h-3 w-3" aria-hidden /> : <WifiOff className="h-3 w-3" aria-hidden />}{connected ? 'Live' : 'Reconnecting…'}</Badge>
          <button type="button" onClick={() => setSound((s) => !s)} className="flex items-center gap-1.5 hover:text-foreground" aria-pressed={sound}>
            {sound ? <Volume2 className="h-4 w-4" aria-hidden /> : <VolumeX className="h-4 w-4" aria-hidden />} Sound {sound ? 'on' : 'off'}
          </button>
        </div>
      </div>

      <div className="space-y-4">
        <ScanFeedback feedback={feedback} />

        <Card className="p-5">
          <div className="flex items-end justify-between">
            <div><p className="text-sm text-muted-foreground">Checked in</p><p className="font-display text-3xl font-semibold tabular-nums" data-testid="live-count">{t?.checkedIn ?? '–'}<span className="text-lg text-muted-foreground"> / {t?.registered ?? '–'}</span></p></div>
            <p className="text-sm tabular-nums text-muted-foreground">{t ? `${t.currentlyInside} inside · ${t.late} late · ${pct}%` : ''}</p>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Attendance"><div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${pct}%` }} /></div>
        </Card>

        <Card>
          <CardHeader><CardTitle>Manual lookup</CardTitle></CardHeader>
          <CardContent>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setSubmitted(term.trim()); }}>
              <Input aria-label="Pass code, registration ID, roll number, email or name" placeholder="Pass code, registration ID, roll no. or name" value={term} onChange={(e) => setTerm(e.target.value)} maxLength={100} />
              <Button type="submit" variant="outline" disabled={term.trim().length < 2}><Search className="h-4 w-4" /><span className="sr-only sm:not-sr-only">Find</span></Button>
            </form>
            <div className="mt-3" aria-live="polite">
              {found.isFetching && <p className="py-3 text-center text-sm text-muted-foreground">Searching…</p>}
              {found.isError && <p role="alert" className="py-3 text-sm text-destructive">{errorMessage(found.error)}</p>}
              {found.data && found.data.length === 0 && !found.isFetching && <p className="py-3 text-center text-sm text-muted-foreground">No confirmed participant matches “{submitted}”.</p>}
              <ul className="divide-y">
                {found.data?.map((p) => (
                  <li key={p.registrationId} className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <div className="min-w-0"><p className="truncate font-medium">{p.name}</p><p className="truncate text-xs text-muted-foreground">{[p.rollNumber, p.department, p.passCode].filter(Boolean).join(' · ')}</p></div>
                    <div className="flex items-center gap-2">
                      {p.state && <StateBadge state={p.state as never} />}
                      <Button size="sm" variant="outline" disabled={closed} onClick={() => setManual({ registrationId: p.registrationId, name: p.name, mode })}>{mode === 'check_in' ? 'Check in' : 'Check out'}</Button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Recent activity</CardTitle></CardHeader>
          <CardContent>
            {!summary.data?.recentActivity.length ? <p className="py-4 text-center text-sm text-muted-foreground">No scans yet.</p> : (
              <ul className="divide-y">
                {summary.data.recentActivity.slice(0, 8).map((r) => (
                  <li key={`${r.id}-${r.at}`} className="flex items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0"><p className="truncate text-sm font-medium">{r.name}</p><p className="truncate text-xs text-muted-foreground">{r.rollNumber ?? r.session}</p></div>
                    <div className="flex items-center gap-2"><StateBadge state={r.state} late={r.isLate} /><time className="text-xs tabular-nums text-muted-foreground" dateTime={r.at}>{fmtTime(r.at)}</time></div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <ConfirmDialog open={startOpen} onOpenChange={setStartOpen} title="Mark this event as ongoing?" description="Check-in opens immediately. Registration closes and teams are locked from this point." confirmLabel="Mark as ongoing" loading={start.isPending} onConfirm={() => start.mutate()} />
      {manual && sessions.data && <ManualActionDialog eventId={event.id} mode={manual.mode} person={manual} sessions={sessions.data} defaultSessionId={sessionId || undefined} defaultReason="Manual entry at the gate (QR unavailable)" onClose={() => setManual(null)} onDone={() => setSubmitted((s) => s)} />}
    </div>
  );
}
