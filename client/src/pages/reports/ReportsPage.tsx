import { useState } from 'react';
import { toast } from 'sonner';
import { Download } from 'lucide-react';
import { ANALYTICS_REPORT_LABELS, ANALYTICS_REPORT_TYPES, type AnalyticsReportType } from '@campusx/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PageHeader } from '@/components/common';
import { useAuth } from '@/features/auth/AuthContext';
import { FilterBar, filtersValid, useFilters } from '@/features/analytics/components';
import { reportsApi } from '@/lib/analytics';
import { errorMessage } from '@/lib/api';

const PLATFORM_ONLY: AnalyticsReportType[] = ['tenant_directory'];
const NO_DATE: AnalyticsReportType[] = ['tenant_usage', 'tenant_directory'];

export default function ReportsPage() {
  const { user } = useAuth();
  const platform = user?.role === 'super_admin';
  const { filters, patch } = useFilters();
  const [busy, setBusy] = useState<string | null>(null);
  const [last, setLast] = useState<{ type: string; rows: number; truncated: boolean } | null>(null);
  const types = ANALYTICS_REPORT_TYPES.filter((t) => t !== 'audit_log' && (platform || !PLATFORM_ONLY.includes(t)));
  const valid = filtersValid(filters);
  const run = async (type: AnalyticsReportType) => {
    setBusy(type);
    try {
      const r = await reportsApi.download(type, filters);
      setLast({ type, rows: r.rows, truncated: r.truncated });
      r.truncated ? toast.warning('The export row limit was reached. Narrow the filters to get the rest.') : toast.success(`Downloaded ${r.rows.toLocaleString()} rows`);
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(null); }
  };
  return (
    <div>
      <PageHeader title="Reports & exports" description="Download CSV files that match exactly what the dashboards show for the same filters. Reports contain aggregate figures and event titles — no student names, e-mails or message content. Every export is recorded in the audit log." />
      <FilterBar value={filters} onChange={patch} platform={platform} show={{ event: !platform, department: !platform, category: true }} />
      <div className="grid gap-3 md:grid-cols-2">
        {types.map((t) => (
          <Card key={t} className="flex items-center justify-between gap-3 p-4">
            <div><p className="font-medium">{ANALYTICS_REPORT_LABELS[t]}</p><p className="text-xs text-muted-foreground">{NO_DATE.includes(t) ? 'Current figures; date range not used.' : `${filters.from} → ${filters.to}`}</p></div>
            <Button variant="outline" size="sm" disabled={busy !== null || (!valid && !NO_DATE.includes(t))} onClick={() => run(t)} aria-label={`Download ${ANALYTICS_REPORT_LABELS[t]}`}><Download className="mr-1.5 h-4 w-4" aria-hidden />{busy === t ? 'Preparing…' : 'CSV'}</Button>
          </Card>
        ))}
      </div>
      {last && <p role="status" className="mt-4 text-sm text-muted-foreground">Last download: {ANALYTICS_REPORT_LABELS[last.type as AnalyticsReportType]} — {last.rows.toLocaleString()} rows{last.truncated ? ' (limit reached; not every row is included)' : ''}.</p>}
      <p className="mt-4 text-xs text-muted-foreground">Cells that could be read as spreadsheet formulas are neutralised. Exports stop at 10,000 rows.</p>
    </div>
  );
}
