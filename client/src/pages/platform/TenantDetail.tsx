import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowLeft } from 'lucide-react';
import { TENANT_FEATURE_KEYS, TENANT_FEATURE_META, TENANT_LIMIT_KEYS, TENANT_LIMIT_META, TENANT_LIMIT_MAX, type TenantLimitKey } from '@campusx/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
import { FormError, PageHeader, StatCard, StatusBadge } from '@/components/common';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { CardsSkeleton, Panel, QueryBoundary } from '@/features/analytics/components';
import { UsageMeter, UsageWarnings } from '@/features/analytics/usage';
import { errorMessage } from '@/lib/api';
import { tenantApi, type TenantDetail as Detail } from '@/lib/analytics';
import { formatDate, titleCase } from '@/lib/utils';

export default function TenantDetail() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['platform-tenant', id], queryFn: () => tenantApi.get(id) });
  return (
    <div>
      <Link to="/app/platform/tenants" className="mb-3 inline-flex items-center gap-1 text-sm text-primary hover:underline"><ArrowLeft className="h-4 w-4" aria-hidden />All colleges</Link>
      <QueryBoundary q={q} skeleton={<CardsSkeleton n={4} />}>{(d) => <Body d={d} id={id} />}</QueryBoundary>
    </div>
  );
}

function Body({ d, id }: { d: Detail; id: string }) {
  const c = d.college;
  return (
    <>
      <PageHeader title={c.name} description={`${c.code} · ${titleCase(c.type ?? '')}${c.city ? ` · ${c.city}` : ''} · registered ${formatDate(c.createdAt)}`} actions={<StatusBadge status={c.status} />} />
      {c.statusReason && <p className="mb-4 rounded-md border bg-secondary p-3 text-sm">Status note: {c.statusReason}</p>}
      <UsageWarnings warnings={d.usage.warnings} />
      <div className="mb-6 grid gap-4 md:grid-cols-2">{d.usage.limits.map((r) => <UsageMeter key={r.key} row={r} />)}</div>
      <ConfigForm d={d} id={id} />
      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Object.entries({ 'Events created': d.activityLast30Days.eventsCreated, Registrations: d.activityLast30Days.registrations, 'Check-ins': d.activityLast30Days.checkIns, 'Certificates issued': d.activityLast30Days.certificatesIssued, 'AI requests': d.activityLast30Days.aiRequests, 'People signed in': d.activityLast30Days.usersSignedIn }).map(([l, v]) => <StatCard key={l} label={`${l} (30 days)`} value={Number(v).toLocaleString()} />)}
      </div>
      <Panel title="People by role" description="Counts only. Names and e-mail addresses are managed by the college.">
        <Table><THead><TR><TH>Role</TH><TH className="text-right">Active</TH><TH className="text-right">Pending</TH><TH className="text-right">Suspended</TH><TH className="text-right">Deactivated</TH></TR></THead>
          <TBody>{Object.entries(d.people.byRole).map(([role, s]) => <TR key={role}><TD>{titleCase(role)}</TD>{['active', 'pending_approval', 'suspended', 'deactivated'].map((k) => <TD key={k} className="text-right tabular-nums">{s[k] ?? 0}</TD>)}</TR>)}</TBody></Table>
      </Panel>
      {c.admin && <p className="text-sm text-muted-foreground">College administrator: {c.admin.name} ({c.admin.email}).</p>}
      <p className="mt-2 text-sm"><Link className="text-primary hover:underline" to={`/app/analytics`}>Open platform analytics</Link> and choose this college for its aggregate trends, or <Link className="text-primary hover:underline" to={`/app/audit?collegeId=${id}`}>review its audit log</Link>.</p>
    </>
  );
}

function ConfigForm({ d, id }: { d: Detail; id: string }) {
  const qc = useQueryClient();
  const cfg = d.config;
  const [limits, setLimits] = useState<Record<TenantLimitKey, string>>(() => Object.fromEntries(TENANT_LIMIT_KEYS.map((k) => [k, cfg.limits[k] === null ? '' : String(cfg.limits[k])])) as Record<TenantLimitKey, string>);
  const [features, setFeatures] = useState(cfg.features);
  const [notes, setNotes] = useState(cfg.notes ?? '');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setLimits(Object.fromEntries(TENANT_LIMIT_KEYS.map((k) => [k, cfg.limits[k] === null ? '' : String(cfg.limits[k])])) as Record<TenantLimitKey, string>); setFeatures(cfg.features); setNotes(cfg.notes ?? ''); }, [cfg]);
  const m = useMutation({
    mutationFn: (limitsParsed: Record<TenantLimitKey, number | null>) => tenantApi.configure(id, { limits: limitsParsed, features, notes: notes.trim() || null }),
    onSuccess: () => { toast.success('Configuration saved'); setError(null); qc.invalidateQueries({ queryKey: ['platform-tenant', id] }); qc.invalidateQueries({ queryKey: ['platform-tenants'] }); },
    onError: (e) => setError(errorMessage(e)),
  });
  /** Validates every limit in the browser first (the server validates again): whole numbers only, empty = no limit. */
  const submit = () => {
    const parsed = {} as Record<TenantLimitKey, number | null>;
    for (const k of TENANT_LIMIT_KEYS) {
      const raw = limits[k].trim();
      if (raw === '') { parsed[k] = null; continue; }
      const n = Number(raw);
      if (!/^\d+$/.test(raw) || !Number.isInteger(n) || n > TENANT_LIMIT_MAX) { setError(`${TENANT_LIMIT_META[k].label}: enter a whole number between 0 and ${TENANT_LIMIT_MAX.toLocaleString()}, or leave it empty for no limit.`); return; }
      parsed[k] = n;
    }
    setError(null); m.mutate(parsed);
  };
  return (
    <Panel title="Limits and feature switches" description="Limits apply only to new records; existing data is never removed. Leave a limit empty for no limit. CampusX has no billing, so these are operational settings, not plans.">
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-5" aria-label="Tenant configuration">
        <div className="grid gap-4 md:grid-cols-2">
          {TENANT_LIMIT_KEYS.map((k) => (
            <div key={k}><label htmlFor={`lim-${k}`} className="mb-1 block text-sm font-medium">{TENANT_LIMIT_META[k].label} limit</label>
              <Input id={`lim-${k}`} inputMode="numeric" placeholder="No limit" value={limits[k]} onChange={(e) => setLimits({ ...limits, [k]: e.target.value })} /><p className="mt-1 text-xs text-muted-foreground">{TENANT_LIMIT_META[k].description}</p></div>
          ))}
        </div>
        <fieldset className="space-y-2"><legend className="mb-1 text-sm font-medium">Features</legend>
          {TENANT_FEATURE_KEYS.map((k) => <label key={k} className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={features[k]} onChange={(e) => setFeatures({ ...features, [k]: e.target.checked })} /><span><span className="font-medium">{TENANT_FEATURE_META[k].label}</span><br /><span className="text-xs text-muted-foreground">{TENANT_FEATURE_META[k].description}</span></span></label>)}
        </fieldset>
        <div><label htmlFor="cfg-notes" className="mb-1 block text-sm font-medium">Internal notes</label><Textarea id="cfg-notes" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Why these limits were chosen (visible to platform administrators only)" /></div>
        <FormError message={error} />
        <Button type="submit" loading={m.isPending}>Save configuration</Button>
      </form>
    </Panel>
  );
}
export { Card };
