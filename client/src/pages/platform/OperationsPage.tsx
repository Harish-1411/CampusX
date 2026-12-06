import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, CircleSlash, Info, XCircle, AlertTriangle, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PageHeader } from '@/components/common';
import { QueryBoundary } from '@/features/analytics/components';
import { tenantApi, type OpsStatus } from '@/lib/analytics';

const ICON = { ok: CheckCircle2, degraded: AlertTriangle, down: XCircle, info: Info } as const;
const COLOUR = { ok: 'text-emerald-600', degraded: 'text-amber-600', down: 'text-red-600', info: 'text-muted-foreground' } as const;

export default function OperationsPage() {
  const q = useQuery({ queryKey: ['ops-status'], queryFn: tenantApi.ops, refetchInterval: 30_000 });
  return (
    <div>
      <PageHeader title="Operational status" description="Live checks of this CampusX server. Nothing secret is shown: no environment variables, connection strings or error traces." actions={<Button variant="outline" size="sm" onClick={() => q.refetch()} loading={q.isFetching}><RefreshCw className="mr-1.5 h-4 w-4" aria-hidden />Run checks again</Button>} />
      <QueryBoundary q={q}>
        {(s: OpsStatus) => (
          <>
            <Card className="mb-4 flex items-center gap-3 p-5" role="status"><span className={COLOUR[s.status]}>{s.status === 'ok' ? <CheckCircle2 className="h-7 w-7" aria-hidden /> : s.status === 'degraded' ? <AlertTriangle className="h-7 w-7" aria-hidden /> : <XCircle className="h-7 w-7" aria-hidden />}</span><div><p className="font-display text-xl font-semibold">{s.status === 'ok' ? 'All systems operational' : s.status === 'degraded' ? 'Operating with warnings' : 'A critical check is failing'}</p><p className="text-sm text-muted-foreground">Checked {new Date(s.generatedAt).toLocaleTimeString()} in {s.durationMs} ms · Node {s.runtime.node} · {s.runtime.environment}</p></div></Card>
            <Card className="divide-y">{s.checks.map((c) => { const Icon = ICON[c.status] ?? CircleSlash; return (
              <div key={c.name} className="flex items-start gap-3 p-4" data-testid={`check-${c.name}`}><Icon className={`mt-0.5 h-5 w-5 ${COLOUR[c.status]}`} aria-hidden /><div className="flex-1"><p className="font-medium">{c.name}</p><p className="text-sm text-muted-foreground">{c.detail}</p></div><div className="text-right">{c.latencyMs !== undefined && <p className="text-xs tabular-nums text-muted-foreground">{c.latencyMs} ms</p>}<Badge variant={c.status === 'ok' ? 'success' : c.status === 'down' ? 'danger' : c.status === 'degraded' ? 'warning' : 'muted'}>{c.status === 'info' ? 'Not configured' : c.status}</Badge></div></div>
            ); })}</Card>
          </>
        )}
      </QueryBoundary>
    </div>
  );
}
