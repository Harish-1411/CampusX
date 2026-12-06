import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Field } from '@/components/common';
import { errorMessage } from '@/lib/api';
import { attendanceApi, type SessionRow } from '@/lib/attendance';
import { fromLocalInput, toLocalInput } from '@/lib/events';

export interface CorrectionTarget { attendanceId: string; name: string; sessionTitle: string; status: string | null; checkedInAt: string | null; checkedOutAt: string | null }

/** Manual attendance correction. A reason is mandatory and the whole change is kept in the record's history. */
export function CorrectionDialog({ eventId, target, onClose }: { eventId: string; target: CorrectionTarget; onClose: () => void }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState(target.status ?? 'present');
  const [inAt, setInAt] = useState(toLocalInput(target.checkedInAt ?? undefined));
  const [outAt, setOutAt] = useState(toLocalInput(target.checkedOutAt ?? undefined));
  const [reason, setReason] = useState('');
  const attended = status === 'present' || status === 'late';

  const body = () => {
    const b: Record<string, unknown> = { reason: reason.trim() };
    if (status !== target.status) b.status = status;
    if (attended && inAt && inAt !== toLocalInput(target.checkedInAt ?? undefined)) b.checkedInAt = fromLocalInput(inAt);
    if (attended && outAt !== toLocalInput(target.checkedOutAt ?? undefined)) b.checkedOutAt = outAt ? fromLocalInput(outAt) : null;
    return b;
  };
  const save = useMutation({
    mutationFn: () => attendanceApi.correct(target.attendanceId, body()),
    onSuccess: () => { toast.success('Attendance updated'); void qc.invalidateQueries({ queryKey: ['attendance', eventId] }); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const tooShort = reason.trim().length < 5;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Correct attendance</DialogTitle>
          <DialogDescription>{target.name} · {target.sessionTitle}. Every correction is recorded with your name and reason.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Field label="Status" htmlFor="c-status">
            <Select id="c-status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="present">Present (on time)</option><option value="late">Present (late)</option><option value="absent">Absent</option><option value="excused">Excused</option>
            </Select>
          </Field>
          {attended && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Checked in at" htmlFor="c-in"><Input id="c-in" type="datetime-local" value={inAt} onChange={(e) => setInAt(e.target.value)} /></Field>
              <Field label="Checked out at" htmlFor="c-out" hint="Leave empty if still inside"><Input id="c-out" type="datetime-local" value={outAt} onChange={(e) => setOutAt(e.target.value)} /></Field>
            </div>
          )}
          {!attended && <p className="rounded-md bg-secondary p-3 text-sm text-muted-foreground">Check-in and check-out times are cleared for absent or excused records.</p>}
          <Field label="Reason (required)" htmlFor="c-reason" hint="At least 5 characters. Visible in the audit history.">
            <Textarea id="c-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button loading={save.isPending} disabled={tooShort} onClick={() => save.mutate()}>Save correction</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Manual check-in/out for someone whose QR is unavailable. */
export function ManualActionDialog({ eventId, mode, person, sessions, defaultSessionId, defaultReason = '', onClose, onDone }: {
  eventId: string; mode: 'check_in' | 'check_out'; person: { registrationId: string; name: string }; sessions: SessionRow[]; defaultSessionId?: string; defaultReason?: string; onClose: () => void; onDone?: () => void;
}) {
  const qc = useQueryClient();
  const [sessionId, setSessionId] = useState(defaultSessionId ?? (sessions.length === 1 ? sessions[0]!.id : ''));
  const [reason, setReason] = useState(defaultReason);
  const go = useMutation({
    mutationFn: () => attendanceApi.manual(eventId, mode, { registrationId: person.registrationId, reason: reason.trim(), ...(sessionId ? { sessionId } : {}) }),
    onSuccess: () => { toast.success(`${person.name} ${mode === 'check_in' ? 'checked in' : 'checked out'}`); void qc.invalidateQueries({ queryKey: ['attendance', eventId] }); onDone?.(); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const needSession = sessions.length > 1 && !sessionId;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Manual {mode === 'check_in' ? 'check-in' : 'check-out'}</DialogTitle>
          <DialogDescription>{person.name}. This is logged as a manual entry under your name.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {sessions.length > 1 && (
            <Field label="Session" htmlFor="m-session">
              <Select id="m-session" value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
                <option value="">Choose a session…</option>{sessions.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
              </Select>
            </Field>
          )}
          <Field label="Reason (required)" htmlFor="m-reason"><Textarea id="m-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button loading={go.isPending} disabled={reason.trim().length < 5 || needSession} onClick={() => go.mutate()}>{mode === 'check_in' ? 'Check in' : 'Check out'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
