import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AUDIT_OUTCOMES } from '@campusx/shared';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/features/auth/AuthContext';
import { errorMessage } from '@/lib/api';
import { Card } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { EmptyState, ErrorState, PageHeader, Pagination, StatusBadge, TableSkeleton } from '@/components/common';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { formatDate, titleCase } from '@/lib/utils';
import { auditApi } from '@/services';

export default function AuditLogs() {
  const [action, setAction] = useState('');
  const [outcome, setOutcome] = useState('');
  const [page, setPage] = useState(1);
  // Slice 8: free-text search, actor, date range and (platform administrators) tenant filters.
  const { user } = useAuth();
  const platform = user?.role === 'super_admin';
  const [search, setSearch] = useState('');
  const [actor, setActor] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [scope, setScope] = useState<'all' | 'platform'>('all');
  const [exporting, setExporting] = useState(false);
  // Slice 7: deep links such as /app/audit?actionPrefix=certificate. narrow the log to one area.
  const [params, setParams] = useSearchParams();
  const actionPrefix = params.get('actionPrefix') ?? '';
  const collegeId = platform ? params.get('collegeId') ?? '' : '';
  const badRange = !!from && !!to && from > to;
  const filters = { action, actionPrefix: actionPrefix || undefined, outcome, q: search || undefined, actor: actor || undefined, from: from ? `${from}T00:00:00.000Z` : undefined, to: to ? `${to}T23:59:59.999Z` : undefined, collegeId: collegeId || undefined, platformOnly: platform && scope === 'platform' ? 'true' : undefined };
  const q = useQuery({ queryKey: ['audit', filters, page], queryFn: () => auditApi.list({ ...filters, page, limit: 20 }), enabled: !badRange });
  return (
    <>
      <PageHeader title="Audit log" description={platform ? 'A permanent, append-only record of sensitive actions across the platform. Entries cannot be edited or deleted. Secrets are never stored.' : 'A permanent, append-only record of sensitive actions in your college. Entries cannot be edited or deleted.'}
        actions={<Button variant="outline" size="sm" loading={exporting} disabled={badRange} onClick={async () => { setExporting(true); try { const r = await auditApi.exportCsv(filters); r.truncated ? toast.warning('Export limit reached; narrow the filters for the rest.') : toast.success(`Downloaded ${r.rows.toLocaleString()} rows`); } catch (e) { toast.error(errorMessage(e)); } finally { setExporting(false); } }}>Export CSV</Button>} />
      {actionPrefix && (
        <p className="mb-3 flex items-center gap-2 text-sm" role="status">Showing only <code className="rounded bg-secondary px-1.5 py-0.5">{actionPrefix}*</code> actions.
          <button className="underline" onClick={() => { setParams({}); setPage(1); }}>Show everything</button></p>
      )}
      <div className="mb-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Input placeholder="Search action, entity or actor" aria-label="Search the audit log" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        <Input placeholder="Actor e-mail contains…" aria-label="Filter by actor e-mail" value={actor} onChange={(e) => { setActor(e.target.value); setPage(1); }} />
        <div className="flex items-center gap-2"><label htmlFor="au-from" className="text-xs text-muted-foreground">From</label><Input id="au-from" type="date" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setPage(1); }} /></div>
        <div className="flex items-center gap-2"><label htmlFor="au-to" className="text-xs text-muted-foreground">To</label><Input id="au-to" type="date" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setPage(1); }} /></div>
      </div>
      {badRange && <p role="alert" className="mb-3 text-sm text-destructive">The start date must be on or before the end date.</p>}
      {platform && collegeId && <p className="mb-3 text-sm" role="status">Showing one college only. <button className="underline" onClick={() => { const p = new URLSearchParams(params); p.delete('collegeId'); setParams(p); setPage(1); }}>Show all</button></p>}
      {platform && <div className="mb-3"><label htmlFor="au-scope" className="sr-only">Visibility</label><Select id="au-scope" className="sm:w-60" value={scope} onChange={(e) => { setScope(e.target.value as 'all' | 'platform'); setPage(1); }}><option value="all">All tenants and platform</option><option value="platform">Platform-level only</option></Select></div>}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <Input className="sm:max-w-xs" placeholder="Exact action, e.g. user.suspend" aria-label="Filter by action" value={action} onChange={(e) => { setAction(e.target.value.trim()); setPage(1); }} />
        <Select className="sm:w-44" aria-label="Filter by outcome" value={outcome} onChange={(e) => { setOutcome(e.target.value); setPage(1); }}><option value="">All outcomes</option>{AUDIT_OUTCOMES.map((o) => <option key={o} value={o}>{titleCase(o)}</option>)}</Select>
      </div>
      <Card>
        {badRange ? <EmptyState title="Fix the date range" description="The start date must be on or before the end date." /> : q.isLoading ? <TableSkeleton rows={10} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.data.length === 0 ? <EmptyState title="No matching entries" /> : (
          <>
            <Table>
              <THead><TR><TH>When</TH><TH>Actor</TH>{platform && <TH>College</TH>}<TH>Action</TH><TH>Outcome</TH><TH>Details</TH></TR></THead>
              <TBody>
                {q.data!.data.map((e) => (
                  <TR key={e.id}>
                    <TD className="whitespace-nowrap text-xs">{formatDate(e.createdAt)}</TD>
                    <TD><p>{e.actorId?.name ?? e.actorEmail ?? 'Anonymous'}</p><p className="text-xs text-muted-foreground">{e.actorRole ? titleCase(e.actorRole) : ''}</p></TD>
                    {platform && <TD className="text-xs">{e.tenant ? e.tenant.name : <span className="text-muted-foreground">Platform</span>}</TD>}
                    <TD><code className="rounded bg-secondary px-1.5 py-0.5 text-xs">{e.action}</code></TD>
                    <TD><StatusBadge status={e.outcome} /></TD>
                    <TD>{e.metadata && Object.keys(e.metadata).length > 0 ? (
                      <details className="text-xs"><summary className="cursor-pointer text-primary">View</summary><pre className="mt-1 max-w-xs overflow-x-auto whitespace-pre-wrap rounded bg-secondary p-2">{JSON.stringify(e.metadata, null, 2)}</pre></details>
                    ) : <span className="text-muted-foreground">—</span>}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination meta={q.data!.meta} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}
