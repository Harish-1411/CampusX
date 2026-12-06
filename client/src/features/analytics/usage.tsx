import { AlertTriangle, CheckCircle2, Infinity as Unlimited } from 'lucide-react';
import type { TenantUsage, UsageRow } from '@/lib/analytics';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

const STATE: Record<UsageRow['state'], { label: string; variant: 'success' | 'warning' | 'danger' | 'muted'; bar: string }> = {
  unlimited: { label: 'No limit', variant: 'muted', bar: 'bg-primary' }, ok: { label: 'Within limit', variant: 'success', bar: 'bg-emerald-500' },
  warning: { label: 'Nearing limit', variant: 'warning', bar: 'bg-amber-500' }, reached: { label: 'Limit reached', variant: 'danger', bar: 'bg-red-500' }, over: { label: 'Over limit', variant: 'danger', bar: 'bg-red-500' },
};

export function UsageMeter({ row }: { row: UsageRow }) {
  const s = STATE[row.state];
  return (
    <Card className="p-4" data-testid={`usage-${row.key}`}>
      <div className="flex items-start justify-between gap-2"><div><p className="font-medium">{row.label}</p><p className="text-xs text-muted-foreground">{row.description}</p></div><Badge variant={s.variant}>{s.label}</Badge></div>
      <p className="mt-3 font-display text-2xl font-semibold tabular-nums">{row.used.toLocaleString()}<span className="text-base font-normal text-muted-foreground"> {row.limit === null ? <>of <Unlimited className="inline h-4 w-4" aria-label="no limit" /></> : `of ${row.limit.toLocaleString()}`}</span></p>
      {row.limit !== null && <div className="mt-2 h-2 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={row.percent ?? 0} aria-label={`${row.label} usage`}><div className={cn('h-full rounded-full', s.bar)} style={{ width: `${row.percent ?? 0}%` }} /></div>}
      <p className="mt-2 text-xs text-muted-foreground">Enforced when: {row.enforcedBy}.</p>
    </Card>
  );
}

export function UsageWarnings({ warnings }: { warnings: TenantUsage['warnings'] }) {
  if (warnings.length === 0) return <p className="mb-4 flex items-center gap-2 text-sm text-muted-foreground" role="status"><CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden />Everything is within its limits.</p>;
  return (
    <ul className="mb-4 space-y-2" aria-label="Usage warnings">{warnings.map((w) => (
      <li key={w.key} role="alert" className={cn('flex items-start gap-2 rounded-md border p-3 text-sm', w.level === 'warning' ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-red-300 bg-red-50 text-red-900')}><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{w.message}</li>
    ))}</ul>
  );
}
