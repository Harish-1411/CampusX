import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/input';

export const MIN_REASON = 5;

/** Destructive-action dialog that insists on a written reason (the server needs at least 5 characters and stores it in the audit trail). */
export function ReasonDialog(props: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description: string; confirmLabel: string;
  destructive?: boolean; loading?: boolean; onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const short = reason.trim().length < MIN_REASON;
  return (
    <Dialog open={props.open} onOpenChange={(o) => { if (!o) setReason(''); props.onOpenChange(o); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{props.title}</DialogTitle><DialogDescription>{props.description}</DialogDescription></DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="reason-text">Reason (kept in the audit log)</Label>
          <Textarea id="reason-text" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} aria-describedby="reason-hint" />
          <p id="reason-hint" className="text-xs text-muted-foreground">At least {MIN_REASON} characters.</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>Cancel</Button>
          <Button variant={props.destructive ? 'destructive' : 'default'} loading={props.loading} disabled={short} onClick={() => props.onConfirm(reason.trim())}>{props.confirmLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
