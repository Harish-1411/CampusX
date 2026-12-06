import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { PageHeader, StatCard } from '@/components/common';
import { Card } from '@/components/ui/card';
import { CardsSkeleton, Panel, QueryBoundary } from '@/features/analytics/components';
import { tenantApi } from '@/lib/analytics';
import { titleCase } from '@/lib/utils';

export default function PlatformDashboard() {
  const q = useQuery({ queryKey: ['platform-overview'], queryFn: tenantApi.overview, refetchInterval: 60_000 });
  return (
    <div>
      <PageHeader title="Platform administration" description="Operational overview across all colleges. Only counts and settings are shown — never students’ chats, resumes or AI conversations." />
      <QueryBoundary q={q} skeleton={<CardsSkeleton n={8} />}>
        {(o) => (
          <>
            <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Colleges" value={o.tenants.total} hint={Object.entries(o.tenants.byStatus).map(([k, v]) => `${v} ${k}`).join(' · ')} />
              <StatCard label="Pending applications" value={o.tenants.pendingApplications} hint="Awaiting review" />
              <StatCard label="People" value={o.users.total.toLocaleString()} hint={`${o.users.notActive} not active`} />
              <StatCard label="Colleges at or over a limit" value={o.tenants.atOrOverLimit} hint={`${o.tenants.nearLimit} nearing · ${o.tenants.withLimitsConfigured} with limits set`} />
            </div>
            <div className="mb-5 grid gap-4 lg:grid-cols-2">
              <Panel title="Last 24 hours">
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  {[['Events created', o.last24Hours.eventsCreated], ['Registrations', o.last24Hours.registrations], ['Check-ins', o.last24Hours.checkIns], ['Certificates issued', o.last24Hours.certificatesIssued], ['New accounts', o.last24Hours.newUsers], ['People signed in', o.last24Hours.usersSignedIn], ['Chat messages', o.last24Hours.chatMessages], ['Notifications', o.last24Hours.notifications]].map(([l, v]) => <div key={l as string}><dt className="text-muted-foreground">{l}</dt><dd className="font-display text-xl font-semibold tabular-nums">{Number(v).toLocaleString()}</dd></div>)}
                </dl>
              </Panel>
              <Panel title="Last 7 days">
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  {[['Events created', o.last7Days.eventsCreated], ['Registrations', o.last7Days.registrations], ['Check-ins', o.last7Days.checkIns], ['Certificates issued', o.last7Days.certificatesIssued], ['New accounts', o.last7Days.newUsers], ['People signed in', o.last7Days.usersSignedIn]].map(([l, v]) => <div key={l as string}><dt className="text-muted-foreground">{l}</dt><dd className="font-display text-xl font-semibold tabular-nums">{Number(v).toLocaleString()}</dd></div>)}
                </dl>
              </Panel>
            </div>
            <div className="mb-5 grid gap-4 lg:grid-cols-3">
              <Card className="p-5"><h2 className="mb-2 font-display text-lg font-semibold">People by role</h2><ul className="space-y-1 text-sm">{Object.entries(o.users.byRole).map(([r, n]) => <li key={r} className="flex justify-between"><span>{titleCase(r)}</span><span className="tabular-nums">{n.toLocaleString()}</span></li>)}</ul></Card>
              <Card className="p-5"><h2 className="mb-2 font-display text-lg font-semibold">Events by status</h2><ul className="space-y-1 text-sm">{Object.entries(o.events.byStatus).map(([r, n]) => <li key={r} className="flex justify-between"><span>{titleCase(r)}</span><span className="tabular-nums">{n.toLocaleString()}</span></li>)}</ul></Card>
              <Card className="p-5"><h2 className="mb-2 font-display text-lg font-semibold">Security (24 h)</h2><ul className="space-y-1 text-sm">{Object.entries(o.last24Hours.auditByOutcome as Record<string, number>).map(([r, n]) => <li key={r} className="flex justify-between"><span>Audit entries: {r}</span><span className="tabular-nums">{n}</span></li>)}{Object.keys(o.last24Hours.auditByOutcome).length === 0 && <li className="text-muted-foreground">No audit entries</li>}</ul></Card>
            </div>
            <p className="text-sm text-muted-foreground">Next: <Link className="text-primary hover:underline" to="/app/platform/tenants">manage colleges</Link> · <Link className="text-primary hover:underline" to="/app/platform/operations">operational status</Link> · <Link className="text-primary hover:underline" to="/app/analytics">platform analytics</Link>. Generated {new Date(o.generatedAt).toLocaleTimeString()}.</p>
          </>
        )}
      </QueryBoundary>
    </div>
  );
}
