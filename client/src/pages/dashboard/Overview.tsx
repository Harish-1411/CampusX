import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Circle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ROLE_LABELS } from '@campusx/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, PageHeader, StatCard, StatusBadge } from '@/components/common';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/features/auth/AuthContext';
import { titleCase } from '@/lib/utils';
import { fmtDateTime, STATUS_LABELS, STATUS_TONE } from '@/lib/events';
import { registrationsApi, statsApi, teamsApi } from '@/services';
import type { OrganizerOverview, Overview as OverviewData } from '@/types/api';

function AdminOverview() {
  const { user } = useAuth();
  const q = useQuery({ queryKey: ['stats'], queryFn: statsApi.overview });
  if (q.isLoading) return <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28" />)}</div>;
  if (q.isError) return <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card>;
  const s = q.data as OverviewData;
  const byRole = Object.entries(s.users.byRole);
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {s.scope === 'platform' ? (
          <>
            <StatCard label="Colleges" value={s.colleges?.total ?? 0} hint={`${s.colleges?.active ?? 0} active`} />
            <Link to="/app/colleges" className="block"><StatCard label="Awaiting review" value={s.colleges?.pending ?? 0} hint="Open applications" /></Link>
            <StatCard label="Users" value={s.users.total} />
            <StatCard label="Audit events (7 days)" value={s.auditEvents7d} />
          </>
        ) : (
          <>
            <StatCard label="People" value={s.users.total} />
            <StatCard label="Students" value={s.users.byRole.student ?? 0} />
            <StatCard label="Active departments" value={s.departments?.active ?? 0} hint={`${s.departments?.total ?? 0} in total`} />
            <StatCard label="Audit events (7 days)" value={s.auditEvents7d} />
          </>
        )}
      </div>
      {s.scope === 'college' && s.events && (
        <Card>
          <CardHeader className="flex-row items-center justify-between"><CardTitle>Events</CardTitle><Button asChild size="sm" variant="outline"><Link to="/app/events">Manage events</Link></Button></CardHeader>
          <CardContent>
            {s.events.total === 0 ? <p className="text-sm text-muted-foreground">No events yet.</p> : (
              <div className="flex flex-wrap gap-2">
                {Object.entries(s.events.byStatus).map(([status, n]) => (
                  <Link key={status} to={`/app/events?status=${status}`} className="rounded-md border px-3 py-2 text-sm hover:border-primary/50">
                    <span className="font-display text-xl font-semibold tabular-nums">{n}</span> <span className="text-muted-foreground">{STATUS_LABELS[status as keyof typeof STATUS_LABELS] ?? titleCase(status)}</span>
                  </Link>
                ))}
              </div>
            )}
            {(s.events.byStatus.pending_approval ?? 0) > 0 && <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">{s.events.byStatus.pending_approval} event(s) are waiting for your approval. <Link to="/app/events" className="font-medium underline">Review now</Link></p>}
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle>{user?.role === 'super_admin' ? 'Users by role' : 'People by role'}</CardTitle></CardHeader>
        <CardContent>
          {byRole.length === 0 ? <p className="text-sm text-muted-foreground">No users yet.</p> : (
            <ul className="space-y-3">
              {byRole.map(([role, count]) => (
                <li key={role} className="flex items-center gap-3 text-sm">
                  <span className="w-40 shrink-0">{ROLE_LABELS[role as keyof typeof ROLE_LABELS] ?? titleCase(role)}</span>
                  <span className="h-2 flex-1 rounded-full bg-secondary"><span className="block h-2 rounded-full bg-primary" style={{ width: `${Math.max(4, (count / s.users.total) * 100)}%` }} /></span>
                  <span className="w-10 text-right font-medium tabular-nums">{count}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function MemberOverview() {
  const { user, college } = useAuth();
  if (!user) return null;
  const checks = [
    ['Add a short bio', !!user.bio],
    ['List your skills', user.skills.length > 0],
    ['Link your GitHub profile', !!user.githubUrl],
    ['Choose your department', !!user.departmentId],
  ] as const;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader><CardTitle>Your account</CardTitle></CardHeader>
        <CardContent>
          <dl className="grid grid-cols-[120px_1fr] gap-y-3 text-sm">
            <dt className="text-muted-foreground">Role</dt><dd>{ROLE_LABELS[user.role]}</dd>
            <dt className="text-muted-foreground">College</dt><dd>{college?.name ?? 'Independent (no college)'}</dd>
            <dt className="text-muted-foreground">Status</dt><dd><StatusBadge status={user.status} /></dd>
            <dt className="text-muted-foreground">Points</dt><dd className="tabular-nums">{user.points}</dd>
          </dl>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Complete your profile</CardTitle></CardHeader>
        <CardContent>
          <ul className="space-y-2 text-sm">
            {checks.map(([label, done]) => (
              <li key={label} className="flex items-center gap-2">
                {done ? <CheckCircle2 className="h-4 w-4 text-success" aria-label="Done" /> : <Circle className="h-4 w-4 text-muted-foreground" aria-label="To do" />}
                <span className={done ? 'text-muted-foreground line-through' : ''}>{label}</span>
              </li>
            ))}
          </ul>
          <Link to="/app/profile" className="mt-4 inline-block text-sm font-medium text-primary hover:underline">Edit profile</Link>
        </CardContent>
      </Card>
    </div>
  );
}

function OrganizerOverviewPanel() {
  const q = useQuery({ queryKey: ['stats'], queryFn: statsApi.overview });
  if (q.isLoading) return <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28" />)}</div>;
  if (q.isError) return <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card>;
  const s = q.data as OrganizerOverview;
  const by = s.events.byStatus;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="My events" value={s.events.total} hint={`${(by.draft ?? 0) + (by.rejected ?? 0)} need attention`} />
        <StatCard label="Awaiting approval" value={by.pending_approval ?? 0} />
        <StatCard label="Confirmed participants" value={s.registrations.confirmed ?? 0} />
        <StatCard label="On waitlists" value={s.registrations.waitlisted ?? 0} />
      </div>
      <Card>
        <CardHeader className="flex-row items-center justify-between"><CardTitle>Upcoming events</CardTitle><Button asChild size="sm"><Link to="/app/events/new">New event</Link></Button></CardHeader>
        <CardContent>
          {s.upcoming.length === 0 ? <EmptyState title="Nothing scheduled" description="Published events that are coming up appear here." /> : (
            <ul className="divide-y">
              {s.upcoming.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div><Link to={`/app/events/${e.id}`} className="font-medium hover:text-primary hover:underline">{e.title}</Link><p className="text-sm text-muted-foreground">{fmtDateTime(e.startAt)}</p></div>
                  <div className="flex items-center gap-3 text-sm"><span className="tabular-nums">{e.confirmedCount}{e.capacity ? ` / ${e.capacity}` : ''} confirmed{e.waitlistCount ? ` · ${e.waitlistCount} waiting` : ''}</span><Badge variant={STATUS_TONE[e.status as keyof typeof STATUS_TONE] ?? 'default'}>{STATUS_LABELS[e.status as keyof typeof STATUS_LABELS] ?? e.status}</Badge></div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function StudentOverviewPanel() {
  const regs = useQuery({ queryKey: ['my-regs'], queryFn: registrationsApi.mine });
  const teams = useQuery({ queryKey: ['my-teams'], queryFn: teamsApi.mine });
  const now = Date.now();
  const upcoming = (regs.data ?? []).filter((r) => ['confirmed', 'waitlisted'].includes(r.status) && new Date(r.event.endAt).getTime() >= now && r.event.status !== 'cancelled').sort((a, b) => +new Date(a.event.startAt) - +new Date(b.event.startAt));
  const invites = (teams.data ?? []).filter((t) => t.myStatus === 'invited');
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Upcoming events" value={regs.isLoading ? '…' : upcoming.length} />
        <StatCard label="On a waitlist" value={regs.isLoading ? '…' : upcoming.filter((r) => r.status === 'waitlisted').length} />
        <Link to="/app/teams"><StatCard label="Team invitations" value={teams.isLoading ? '…' : invites.length} hint={invites.length ? 'Waiting for your answer' : undefined} /></Link>
      </div>
      <Card>
        <CardHeader className="flex-row items-center justify-between"><CardTitle>Your next events</CardTitle><Button asChild size="sm" variant="outline"><Link to="/events">Explore events</Link></Button></CardHeader>
        <CardContent>
          {regs.isError ? <ErrorState error={regs.error} onRetry={() => regs.refetch()} /> : upcoming.length === 0 ? <EmptyState title="No upcoming events" description="Register for an event and it will show up here." action={<Button asChild><Link to="/events">Find an event</Link></Button>} /> : (
            <ul className="divide-y">
              {upcoming.slice(0, 5).map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div><Link to={`/events/${r.event.slug}`} className="font-medium hover:text-primary hover:underline">{r.event.title}</Link><p className="text-sm text-muted-foreground">{fmtDateTime(r.event.startAt)}</p></div>
                  <div className="flex items-center gap-2"><StatusBadge status={r.status} />{r.waitlistPosition && <span className="text-xs text-muted-foreground">#{r.waitlistPosition} in line</span>}</div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function Overview() {
  const { user } = useAuth();
  const admin = user?.role === 'super_admin' || user?.role === 'college_admin';
  return (
    <>
      <PageHeader title={`Welcome, ${user?.name.split(' ')[0]}`} description={admin || user?.role === 'organizer' ? 'Live figures from your CampusX workspace.' : 'Your CampusX account at a glance.'} />
      {admin ? <AdminOverview /> : user?.role === 'organizer' ? <OrganizerOverviewPanel /> : user?.role === 'student' ? <><StudentOverviewPanel /><div className="mt-6"><MemberOverview /></div></> : <MemberOverview />}
    </>
  );
}
