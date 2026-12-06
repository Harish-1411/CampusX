import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download } from 'lucide-react';
import { EVENT_CATEGORIES, type AnalyticsReportType } from '@campusx/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/common';
import { errorMessage } from '@/lib/api';
import { defaultFilters, fmtDelta, fmtValue, presetRange, reportsApi, type Card as CardData, type Filters } from '@/lib/analytics';
import { cn, titleCase } from '@/lib/utils';
import { collegesApi, departmentsApi, eventsApi } from '@/services';

const PRESETS = [{ label: 'Last 7 days', days: 7 }, { label: 'Last 30 days', days: 30 }, { label: 'Last 90 days', days: 90 }, { label: 'Last 12 months', days: 365 }];

export function useFilters(initial?: Partial<Filters>) {
  const [filters, setFilters] = useState<Filters>({ ...defaultFilters(), ...initial });
  return { filters, setFilters, patch: (p: Partial<Filters>) => setFilters((f) => ({ ...f, ...p })) };
}

/**
 * Date range, comparison and scope filters. Invalid ranges are explained next to the inputs and never sent to the server.
 * `platform` adds the college picker; the department and event pickers only appear when a single college is in scope.
 */
export function FilterBar({ value, onChange, platform = false, show = { event: true, department: true, category: true } }: { value: Filters; onChange: (p: Partial<Filters>) => void; platform?: boolean; show?: { event?: boolean; department?: boolean; category?: boolean } }) {
  const invalid = value.from > value.to ? 'The start date must be on or before the end date.' : (Date.parse(value.to) - Date.parse(value.from)) / 86_400_000 + 1 > 366 ? 'Choose a range of at most 366 days.' : null;
  const single = !platform || !!value.collegeId;
  const colleges = useQuery({ queryKey: ['analytics-colleges'], queryFn: () => collegesApi.list({ status: 'active', limit: 100 }), enabled: platform });
  const depts = useQuery({ queryKey: ['analytics-depts', value.collegeId], queryFn: () => departmentsApi.list({ limit: 100 }), enabled: !platform && !!show.department });
  const events = useQuery({ queryKey: ['analytics-events'], queryFn: () => eventsApi.list({ limit: 100 }), enabled: !platform && !!show.event });
  return (
    <Card className="mb-5 p-4">
      <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6" onSubmit={(e) => e.preventDefault()} aria-label="Analytics filters">
        <div className="lg:col-span-2">
          <label htmlFor="f-preset" className="mb-1 block text-xs font-medium text-muted-foreground">Period</label>
          <Select id="f-preset" value="" onChange={(e) => { const d = Number(e.target.value); if (d) onChange(presetRange(d)); }}>
            <option value="">Quick ranges…</option>{PRESETS.map((p) => <option key={p.days} value={p.days}>{p.label}</option>)}
          </Select>
        </div>
        <div><label htmlFor="f-from" className="mb-1 block text-xs font-medium text-muted-foreground">From</label><Input id="f-from" type="date" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ from: e.target.value })} aria-invalid={!!invalid} /></div>
        <div><label htmlFor="f-to" className="mb-1 block text-xs font-medium text-muted-foreground">To (inclusive)</label><Input id="f-to" type="date" value={value.to} min={value.from} onChange={(e) => e.target.value && onChange({ to: e.target.value })} aria-invalid={!!invalid} /></div>
        {platform && (
          <div className="lg:col-span-2"><label htmlFor="f-college" className="mb-1 block text-xs font-medium text-muted-foreground">College</label>
            <Select id="f-college" value={value.collegeId} onChange={(e) => onChange({ collegeId: e.target.value, departmentId: '', eventId: '' })}><option value="">All colleges (aggregate)</option>{colleges.data?.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></div>
        )}
        {!platform && show.department && (
          <div><label htmlFor="f-dept" className="mb-1 block text-xs font-medium text-muted-foreground">Department</label>
            <Select id="f-dept" value={value.departmentId} onChange={(e) => onChange({ departmentId: e.target.value })}><option value="">All departments</option>{depts.data?.data.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></div>
        )}
        {single && show.event && !platform && (
          <div><label htmlFor="f-event" className="mb-1 block text-xs font-medium text-muted-foreground">Event</label>
            <Select id="f-event" value={value.eventId} onChange={(e) => onChange({ eventId: e.target.value })}><option value="">All events</option>{events.data?.data.map((ev) => <option key={ev.id} value={ev.id}>{ev.title}</option>)}</Select></div>
        )}
        {show.category && (
          <div><label htmlFor="f-cat" className="mb-1 block text-xs font-medium text-muted-foreground">Category</label>
            <Select id="f-cat" value={value.category} onChange={(e) => onChange({ category: e.target.value })}><option value="">All categories</option>{EVENT_CATEGORIES.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}</Select></div>
        )}
        <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={value.compare} onChange={(e) => onChange({ compare: e.target.checked })} />Compare with previous period</label>
        <div className="flex items-end"><Button type="button" variant="outline" onClick={() => onChange({ ...defaultFilters(), collegeId: platform ? '' : value.collegeId })}>Reset</Button></div>
      </form>
      {invalid && <p role="alert" className="mt-2 text-sm text-destructive">{invalid}</p>}
      <p className="mt-2 text-xs text-muted-foreground">Days are UTC calendar days. {value.compare ? 'Compared with the equally long period immediately before.' : ''}</p>
    </Card>
  );
}

export const filtersValid = (f: Filters) => f.from <= f.to && (Date.parse(f.to) - Date.parse(f.from)) / 86_400_000 + 1 <= 366;

export function MetricCard({ card, compare }: { card: CardData; compare: boolean }) {
  const delta = compare ? fmtDelta(card) : null;
  const tone = card.change === null || card.change === 0 ? 'text-muted-foreground' : card.change > 0 ? 'text-emerald-600' : 'text-red-600';
  return (
    <Card className="p-4" title={card.help}>
      <p className="text-sm text-muted-foreground">{card.label}</p>
      {card.available ? <p className="mt-1 font-display text-2xl font-semibold tabular-nums" data-testid={`card-${card.key}`}>{fmtValue(card.value, card.kind)}</p>
        : <p className="mt-1 text-sm text-muted-foreground" data-testid={`card-${card.key}`}>Not available with these filters</p>}
      {compare && card.available && (
        <p className="mt-1 text-xs"><span className={tone}>{delta ?? 'no comparison'}</span> <span className="text-muted-foreground">vs {fmtValue(card.previous, card.kind)} before</span></p>
      )}
    </Card>
  );
}

export const CardsSkeleton = ({ n = 8 }: { n?: number }) => <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true" aria-label="Loading metrics">{Array.from({ length: n }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>;

export function Panel({ title, description, children, actions }: { title: string; description?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <Card className="mb-5 p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-display text-lg font-semibold">{title}</h2>{description && <p className="text-sm text-muted-foreground">{description}</p>}</div>{actions}</div>
      {children}
    </Card>
  );
}

/** Loading / error / unavailable wrapper shared by every section. */
export function QueryBoundary<T>({ q, children, skeleton }: { q: { isLoading: boolean; isError: boolean; error: unknown; data?: T; refetch: () => void }; children: (d: T) => ReactNode; skeleton?: ReactNode }) {
  if (q.isLoading) return <>{skeleton ?? <Skeleton className="h-48 w-full" aria-busy="true" aria-label="Loading" />}</>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return <>{children(q.data as T)}</>;
}

export function Unavailable({ reason }: { reason?: string }) {
  return <p role="status" className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">{reason ?? 'Not available with these filters.'}</p>;
}

export function ExportButton({ type, filters, label = 'Export CSV', extra }: { type: AnalyticsReportType; filters: Partial<Filters>; label?: string; extra?: { status?: string; search?: string } }) {
  const [busy, setBusy] = useState(false);
  useEffect(() => () => undefined, []);
  return (
    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={async () => {
      setBusy(true);
      try {
        const r = await reportsApi.download(type, { ...filters, ...extra });
        r.truncated ? toast.warning(`Downloaded ${r.rows.toLocaleString()} rows — the export limit was reached, so narrow the filters for the rest.`) : toast.success(`Downloaded ${r.rows.toLocaleString()} rows`);
      } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
    }}><Download className="mr-1.5 h-4 w-4" aria-hidden />{busy ? 'Preparing…' : label}</Button>
  );
}
export { cn };
