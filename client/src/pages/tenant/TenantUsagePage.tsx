import { useQuery } from '@tanstack/react-query';
import { TENANT_FEATURE_META, TENANT_FEATURE_KEYS } from '@campusx/shared';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { PageHeader } from '@/components/common';
import { CardsSkeleton, ExportButton, QueryBoundary } from '@/features/analytics/components';
import { UsageMeter, UsageWarnings } from '@/features/analytics/usage';
import { tenantApi } from '@/lib/analytics';

export default function TenantUsagePage() {
  const q = useQuery({ queryKey: ['tenant-usage'], queryFn: tenantApi.myUsage });
  return (
    <div>
      <PageHeader title="Usage & limits" description="What your college is using, and the limits set by the CampusX platform team. Existing data is never removed when a limit is reached." actions={<ExportButton type="tenant_usage" filters={{}} />} />
      <QueryBoundary q={q} skeleton={<CardsSkeleton n={4} />}>
        {(u) => (
          <>
            <p className="mb-3 text-sm text-muted-foreground">{u.college.name} · AI requests are counted for the UTC month {u.period}.{!u.configured && ' No limits have been configured, so nothing is capped.'}</p>
            <UsageWarnings warnings={u.warnings} />
            <div className="grid gap-4 md:grid-cols-2">{u.limits.map((r) => <UsageMeter key={r.key} row={r} />)}</div>
            <h2 className="mb-2 mt-6 font-display text-lg font-semibold">Tracked for information only</h2>
            <div className="grid gap-3 sm:grid-cols-2">{u.info.map((i) => <Card key={i.key} className="p-4"><p className="font-medium">{i.label}</p><p className="font-display text-2xl font-semibold tabular-nums">{i.used.toLocaleString()}</p><p className="text-xs text-muted-foreground">{i.description} No limit applies.</p></Card>)}</div>
            <h2 className="mb-2 mt-6 font-display text-lg font-semibold">Feature switches</h2>
            <Card className="divide-y">{TENANT_FEATURE_KEYS.map((k) => <div key={k} className="flex items-center justify-between gap-3 p-4"><div><p className="font-medium">{TENANT_FEATURE_META[k].label}</p><p className="text-xs text-muted-foreground">{TENANT_FEATURE_META[k].description}</p></div><Badge variant={u.features[k] ? 'success' : 'danger'}>{u.features[k] ? 'On' : 'Off'}</Badge></div>)}</Card>
            <p className="mt-4 text-xs text-muted-foreground">Limits are set by platform administrators. CampusX does not process payments or have subscription plans.</p>
          </>
        )}
      </QueryBoundary>
    </div>
  );
}
