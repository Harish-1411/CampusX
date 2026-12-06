import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { COLLEGE_STATUSES, COLLEGE_TYPES } from '@campusx/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { ConfirmDialog, EmptyState, ErrorState, Field, FormError, PageHeader, Pagination, StatusBadge, TableSkeleton } from '@/components/common';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { ExportButton } from '@/features/analytics/components';
import { errorMessage } from '@/lib/api';
import { tenantApi, type TenantListItem } from '@/lib/analytics';
import { titleCase } from '@/lib/utils';
import { collegesApi } from '@/services';

type Action = 'approve' | 'reject' | 'suspend' | 'reactivate';
const COPY: Record<Action, { title: string; confirm: string; past: string; destructive?: boolean; reason?: boolean }> = {
  approve: { title: 'Approve this college?', confirm: 'Approve', past: 'approved' },
  reject: { title: 'Reject this application?', confirm: 'Reject', past: 'rejected', destructive: true, reason: true },
  suspend: { title: 'Suspend this college?', confirm: 'Suspend', past: 'suspended', destructive: true, reason: true },
  reactivate: { title: 'Reactivate this college?', confirm: 'Reactivate', past: 'reactivated' },
};
const LIMIT_VARIANT = { unlimited: 'muted', ok: 'success', warning: 'warning', reached: 'danger', over: 'danger' } as const;
const LIMIT_LABEL = { unlimited: 'No limits', ok: 'Within limits', warning: 'Nearing limit', reached: 'At limit', over: 'Over limit' } as const;

export default function TenantsPage() {
  const qc = useQueryClient();
  const [status, setStatus] = useState(''), [search, setSearch] = useState(''), [page, setPage] = useState(1);
  const [target, setTarget] = useState<{ t: TenantListItem; action: Action } | null>(null);
  const [onboard, setOnboard] = useState(false);
  const q = useQuery({ queryKey: ['platform-tenants', status, search, page], queryFn: () => tenantApi.list({ status, search, page, limit: 15 }) });
  const m = useMutation({
    mutationFn: ({ t, action, reason }: { t: TenantListItem; action: Action; reason?: string }) => collegesApi.review(t.id, action, reason),
    onSuccess: (_d, v) => { toast.success(`${v.t.name} ${COPY[v.action].past}`); setTarget(null); qc.invalidateQueries({ queryKey: ['platform-tenants'] }); qc.invalidateQueries({ queryKey: ['platform-overview'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const actionsFor = (t: TenantListItem): Action[] => (t.status === 'pending' ? ['approve', 'reject'] : t.status === 'active' ? ['suspend'] : t.status === 'suspended' ? ['reactivate'] : []);
  return (
    <div>
      <PageHeader title="Colleges (tenants)" description="Every college on the platform, with usage against its limits. Open a college to configure limits and feature switches." actions={<div className="flex gap-2"><ExportButton type="tenant_directory" filters={{}} extra={{ status, search }} label="Export directory" /><Button onClick={() => setOnboard(true)}>Onboard a college</Button></div>} />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <Input className="sm:max-w-xs" placeholder="Search by name, code or city" aria-label="Search colleges" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        <Select className="sm:w-44" aria-label="Filter by status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All statuses</option>{COLLEGE_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select>
      </div>
      <Card>
        {q.isLoading ? <TableSkeleton rows={8} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.data.length === 0 ? <EmptyState title="No colleges match" description="Change the search or status filter." /> : (
          <>
            <Table>
              <THead><TR><TH>College</TH><TH>Status</TH><TH className="text-right">People</TH><TH className="text-right">Events</TH><TH className="text-right">Certificates</TH><TH>Limits</TH><TH><span className="sr-only">Actions</span></TH></TR></THead>
              <TBody>{q.data!.data.map((t) => (
                <TR key={t.id}>
                  <TD><Link to={`/app/platform/tenants/${t.id}`} className="font-medium text-primary hover:underline">{t.name}</Link><p className="text-xs text-muted-foreground">{t.code}{t.city ? ` · ${t.city}` : ''}</p></TD>
                  <TD><StatusBadge status={t.status} /></TD>
                  <TD className="text-right tabular-nums">{t.usage.maxUsers}{t.limits.maxUsers !== null ? ` / ${t.limits.maxUsers}` : ''}</TD>
                  <TD className="text-right tabular-nums">{t.usage.maxEvents}{t.limits.maxEvents !== null ? ` / ${t.limits.maxEvents}` : ''}</TD>
                  <TD className="text-right tabular-nums">{t.usage.maxCertificates}{t.limits.maxCertificates !== null ? ` / ${t.limits.maxCertificates}` : ''}</TD>
                  <TD><Badge variant={LIMIT_VARIANT[t.limitState]}>{LIMIT_LABEL[t.limitState]}</Badge></TD>
                  <TD className="space-x-1 whitespace-nowrap text-right">{actionsFor(t).map((a) => <Button key={a} size="sm" variant={a === 'approve' || a === 'reactivate' ? 'default' : 'outline'} onClick={() => setTarget({ t, action: a })}>{COPY[a].confirm}</Button>)}</TD>
                </TR>
              ))}</TBody>
            </Table>
            <Pagination meta={q.data!.meta} onPage={setPage} />
          </>
        )}
      </Card>
      {target && <ConfirmDialog open onOpenChange={(o) => !o && setTarget(null)} title={COPY[target.action].title} description={`${target.t.name} (${target.t.code}). ${target.action === 'suspend' ? 'Its people will not be able to sign in until it is reactivated. No data is deleted.' : ''}`} confirmLabel={COPY[target.action].confirm} destructive={COPY[target.action].destructive} reasonLabel={COPY[target.action].reason ? 'Reason (recorded in the audit log)' : undefined} reasonRequired={COPY[target.action].reason} loading={m.isPending} onConfirm={(reason) => m.mutate({ t: target.t, action: target.action, reason })} />}
      <OnboardDialog open={onboard} onOpenChange={setOnboard} />
    </div>
  );
}

function OnboardDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ name: '', code: '', type: 'university', adminName: '', adminEmail: '', activate: true });
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => tenantApi.onboard({ college: { name: f.name, code: f.code.toUpperCase(), type: f.type }, admin: { name: f.adminName, email: f.adminEmail }, activate: f.activate }),
    onSuccess: (r) => { toast.success(`${r.name} created${r.invited ? ' — a password-setup e-mail was sent to the administrator' : ''}`); onOpenChange(false); setF({ name: '', code: '', type: 'university', adminName: '', adminEmail: '', activate: true }); qc.invalidateQueries({ queryKey: ['platform-tenants'] }); qc.invalidateQueries({ queryKey: ['platform-overview'] }); },
    onError: (e) => setError(errorMessage(e)),
  });
  const ready = f.name.trim().length >= 3 && f.code.trim().length >= 2 && f.adminName.trim().length >= 2 && /.+@.+\..+/.test(f.adminEmail);
  return (
    <Dialog open={open} onOpenChange={(o) => { setError(null); onOpenChange(o); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Onboard a college</DialogTitle><DialogDescription>Creates the college and its administrator. The administrator receives an e-mail to set a password. Limits can be set afterwards on the college page.</DialogDescription></DialogHeader>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setError(null); if (ready) m.mutate(); }}>
          <Field label="College name" htmlFor="ob-name"><Input id="ob-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Code" htmlFor="ob-code" hint="Short unique code"><Input id="ob-code" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} required /></Field>
            <Field label="Type" htmlFor="ob-type"><Select id="ob-type" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{COLLEGE_TYPES.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</Select></Field>
          </div>
          <Field label="Administrator name" htmlFor="ob-an"><Input id="ob-an" value={f.adminName} onChange={(e) => setF({ ...f, adminName: e.target.value })} required /></Field>
          <Field label="Administrator e-mail" htmlFor="ob-ae"><Input id="ob-ae" type="email" value={f.adminEmail} onChange={(e) => setF({ ...f, adminEmail: e.target.value })} required /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.activate} onChange={(e) => setF({ ...f, activate: e.target.checked })} />Activate immediately (otherwise it waits for approval)</label>
          <FormError message={error} />
          <DialogFooter><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" loading={m.isPending} disabled={!ready}>Create college</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
