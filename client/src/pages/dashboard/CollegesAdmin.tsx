import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { COLLEGE_STATUSES } from '@campusx/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { ConfirmDialog, EmptyState, ErrorState, PageHeader, Pagination, StatusBadge, TableSkeleton } from '@/components/common';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { errorMessage } from '@/lib/api';
import { formatDate, titleCase } from '@/lib/utils';
import { collegesApi } from '@/services';
import type { College } from '@/types/api';

type Action = 'approve' | 'reject' | 'suspend' | 'reactivate';
const copy: Record<Action, { title: string; confirm: string; past: string; destructive?: boolean; reason?: boolean }> = {
  approve: { title: 'Approve this college?', confirm: 'Approve', past: 'approved' },
  reject: { title: 'Reject this application?', confirm: 'Reject', past: 'rejected', destructive: true, reason: true },
  suspend: { title: 'Suspend this college?', confirm: 'Suspend', past: 'suspended', destructive: true, reason: true },
  reactivate: { title: 'Reactivate this college?', confirm: 'Reactivate', past: 'reactivated' },
};

export default function CollegesAdmin() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [target, setTarget] = useState<{ college: College; action: Action } | null>(null);

  const q = useQuery({ queryKey: ['colleges', status, search, page], queryFn: () => collegesApi.list({ status, search, page, limit: 15 }) });
  const m = useMutation({
    mutationFn: ({ college, action, reason }: { college: College; action: Action; reason?: string }) => collegesApi.review(college.id, action, reason),
    onSuccess: (_d, v) => { toast.success(`${v.college.name} ${copy[v.action].past}`); setTarget(null); qc.invalidateQueries({ queryKey: ['colleges'] }); qc.invalidateQueries({ queryKey: ['stats'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const actionsFor = (c: College): Action[] => c.status === 'pending' ? ['approve', 'reject'] : c.status === 'active' ? ['suspend'] : c.status === 'suspended' ? ['reactivate'] : [];

  return (
    <>
      <PageHeader title="Colleges" description="Review applications and manage which colleges can use the platform." />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <Input className="sm:max-w-xs" placeholder="Search name, code or city" aria-label="Search colleges" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        <Select className="sm:w-48" aria-label="Filter by status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>
          {COLLEGE_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
        </Select>
      </div>
      <Card>
        {q.isLoading ? <TableSkeleton /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.data.length === 0 ? <EmptyState title="No colleges match" description="Change the filters, or wait for new applications." /> : (
          <>
            <Table>
              <THead><TR><TH>College</TH><TH>Administrator</TH><TH>Status</TH><TH>Applied</TH><TH className="text-right">Actions</TH></TR></THead>
              <TBody>
                {q.data!.data.map((c) => (
                  <TR key={c.id}>
                    <TD><p className="font-medium">{c.name}</p><p className="text-xs text-muted-foreground">{c.code}{c.address?.city ? ` · ${c.address.city}` : ''}</p></TD>
                    <TD>{c.adminUserId ? (<><p>{c.adminUserId.name}</p><p className="text-xs text-muted-foreground">{c.adminUserId.email}</p></>) : '—'}</TD>
                    <TD><StatusBadge status={c.status} />{c.statusReason && <p className="mt-1 max-w-[200px] truncate text-xs text-muted-foreground" title={c.statusReason}>{c.statusReason}</p>}</TD>
                    <TD className="whitespace-nowrap">{formatDate(c.createdAt)}</TD>
                    <TD className="text-right"><div className="flex justify-end gap-2">
                      {actionsFor(c).map((a) => <Button key={a} size="sm" variant={copy[a].destructive ? 'outline' : 'default'} onClick={() => setTarget({ college: c, action: a })}>{copy[a].confirm}</Button>)}
                    </div></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination meta={q.data!.meta} onPage={setPage} />
          </>
        )}
      </Card>
      {target && (
        <ConfirmDialog
          open onOpenChange={(o) => !o && setTarget(null)}
          title={copy[target.action].title}
          description={`${target.college.name} (${target.college.code})`}
          confirmLabel={copy[target.action].confirm}
          destructive={copy[target.action].destructive}
          reasonLabel={copy[target.action].reason ? 'Reason (shared with the college administrator)' : undefined}
          reasonRequired={copy[target.action].reason}
          loading={m.isPending}
          onConfirm={(reason) => m.mutate({ college: target.college, action: target.action, reason })}
        />
      )}
    </>
  );
}
