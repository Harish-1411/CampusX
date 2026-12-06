import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, QrCode, Trash2, MessageSquare, Award } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ConfirmDialog, EmptyState, ErrorState, PageHeader, Pagination, StatCard, StatusBadge, TableSkeleton } from '@/components/common';
import { Skeleton } from '@/components/ui/skeleton';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { useAuth } from '@/features/auth/AuthContext';
import { errorMessage } from '@/lib/api';
import { CATEGORY_LABELS, MODE_LABELS, STATUS_LABELS, STATUS_TONE, fmtDateTime, fmtRange } from '@/lib/events';
import { cn, titleCase } from '@/lib/utils';
import { eventsApi } from '@/services';
import type { ManagedEvent, RegistrationRow } from '@/types/api';

interface ActionDef { action: string; label: string; variant?: 'default' | 'outline' | 'destructive' | 'navy'; adminOnly?: boolean; reason?: 'required' | 'optional'; confirm: string }
const ACTIONS: Record<string, ActionDef[]> = {
  draft: [{ action: 'submit', label: 'Submit for approval', confirm: 'The college admin will review this event. You will not be able to edit it while it is under review.' }],
  rejected: [{ action: 'submit', label: 'Resubmit for approval', confirm: 'Send the updated event back to the college admin for review.' }],
  pending_approval: [
    { action: 'approve', label: 'Approve', adminOnly: true, confirm: 'The organizer will be able to publish this event.' },
    { action: 'reject', label: 'Reject', variant: 'outline', adminOnly: true, reason: 'required', confirm: 'Tell the organizer what needs to change.' },
    { action: 'withdraw', label: 'Withdraw submission', variant: 'outline', confirm: 'The event goes back to draft so you can keep editing.' },
  ],
  approved: [{ action: 'publish', label: 'Publish to catalogue', confirm: 'The event becomes visible in the public catalogue.' }],
  published: [
    { action: 'open_registration', label: 'Open registration', confirm: 'Students within the registration window can now register.' },
    { action: 'start', label: 'Mark as ongoing', variant: 'outline', confirm: 'Registration stops being possible and the event is marked as underway.' },
  ],
  registration_open: [{ action: 'start', label: 'Mark as ongoing', confirm: 'Registrations and team changes are frozen once the event is underway.' }],
  ongoing: [{ action: 'complete', label: 'Mark as completed', confirm: 'The event is finished. This cannot be undone.' }],
};
const CANCELLABLE = ['draft', 'pending_approval', 'approved', 'published', 'registration_open', 'ongoing', 'rejected'];

function Lifecycle({ event }: { event: ManagedEvent }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [pending, setPending] = useState<{ def: ActionDef | 'cancel' | 'delete' } | null>(null);
  const isAdmin = user?.role === 'college_admin';
  const defs = (ACTIONS[event.status] ?? []).filter((d) => !d.adminOnly || isAdmin);
  const canEdit = ['draft', 'rejected', 'approved', 'published', 'registration_open'].includes(event.status);

  const done = (msg: string) => { toast.success(msg); setPending(null); qc.invalidateQueries({ queryKey: ['event', event.id] }); qc.invalidateQueries({ queryKey: ['events'] }); qc.invalidateQueries({ queryKey: ['stats'] }); qc.invalidateQueries({ queryKey: ['event-regs', event.id] }); };
  const run = useMutation({
    mutationFn: ({ action, note }: { action: string; note?: string }) => eventsApi.transition(event.id, action, note),
    onSuccess: (_e, v) => done(v.action === 'cancel' ? 'Event cancelled' : `Done: ${titleCase(v.action)}`),
    onError: (e) => { toast.error(errorMessage(e)); setPending(null); qc.invalidateQueries({ queryKey: ['event', event.id] }); },
  });
  const del = useMutation({
    mutationFn: () => eventsApi.remove(event.id),
    onSuccess: () => { toast.success('Event deleted'); qc.invalidateQueries({ queryKey: ['events'] }); navigate('/app/events'); },
    onError: (e) => { toast.error(errorMessage(e)); setPending(null); },
  });
  const p = pending?.def;

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {defs.map((d, i) => <Button key={d.action} variant={d.variant ?? (i === 0 ? 'default' : 'outline')} onClick={() => setPending({ def: d })}>{d.label}</Button>)}
        {canEdit && <Button asChild variant="outline"><Link to={`/app/events/${event.id}/edit`}>Edit</Link></Button>}
        {['published', 'registration_open', 'ongoing', 'completed', 'results_published', 'certificates_issued'].includes(event.status) && <Button asChild variant="outline"><Link to={`/app/events/${event.id}/attendance`}><QrCode className="h-4 w-4" /> Attendance</Link></Button>}
        {['completed', 'results_published', 'certificates_issued'].includes(event.status) && <Button asChild variant="outline"><Link to={`/app/events/${event.id}/certificates`}><Award className="h-4 w-4" /> Certificates</Link></Button>}
        {['published', 'registration_open', 'ongoing', 'completed', 'results_published', 'certificates_issued'].includes(event.status) && <Button asChild variant="outline"><Link to={`/app/messages?event=${event.id}`}><MessageSquare className="h-4 w-4" /> Event chat</Link></Button>}
        {['published', 'registration_open', 'ongoing', 'completed', 'results_published', 'certificates_issued'].includes(event.status) && <Button asChild variant="ghost"><Link to={`/events/${event.slug}`}>Public page <ExternalLink className="h-3.5 w-3.5" /></Link></Button>}
        {['draft', 'rejected'].includes(event.status) && <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setPending({ def: 'delete' })}><Trash2 className="h-4 w-4" /> Delete</Button>}
        {CANCELLABLE.includes(event.status) && <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setPending({ def: 'cancel' })}>Cancel event</Button>}
      </div>
      {p && p !== 'cancel' && p !== 'delete' && (
        <ConfirmDialog open onOpenChange={(o) => !o && setPending(null)} title={p.label} description={p.confirm} confirmLabel={p.label} destructive={p.action === 'reject'}
          reasonLabel={p.reason ? 'Reason' : undefined} reasonRequired={p.reason === 'required'} loading={run.isPending} onConfirm={(note) => run.mutate({ action: p.action, note })} />
      )}
      {p === 'cancel' && (
        <ConfirmDialog open onOpenChange={(o) => !o && setPending(null)} title="Cancel this event?" confirmLabel="Cancel event" destructive loading={run.isPending}
          description={`This cannot be undone. All ${event.confirmedCount + event.waitlistCount} registrations are cancelled, teams are disbanded and participants are notified.`}
          reasonLabel="Reason (shared with participants, optional)" onConfirm={(note) => run.mutate({ action: 'cancel', note })} />
      )}
      {p === 'delete' && <ConfirmDialog open onOpenChange={(o) => !o && setPending(null)} title="Delete this event?" description="The draft is removed permanently." confirmLabel="Delete" destructive loading={del.isPending} onConfirm={() => del.mutate()} />}
    </>
  );
}

function Registrations({ event }: { event: ManagedEvent }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [target, setTarget] = useState<RegistrationRow | null>(null);
  const q = useQuery({ queryKey: ['event-regs', event.id, status, search, page], queryFn: () => eventsApi.registrations(event.id, { status, search, page, limit: 15 }), placeholderData: (p) => p });
  const remove = useMutation({
    mutationFn: ({ r, reason }: { r: RegistrationRow; reason?: string }) => eventsApi.removeRegistration(event.id, r.id, reason),
    onSuccess: () => { toast.success('Registration removed'); setTarget(null); qc.invalidateQueries({ queryKey: ['event-regs', event.id] }); qc.invalidateQueries({ queryKey: ['event', event.id] }); },
    onError: (e) => { toast.error(errorMessage(e)); setTarget(null); },
  });
  const summary = q.data?.summary ?? {};
  const tabs: [string, string][] = [['', 'All'], ['confirmed', 'Confirmed'], ['waitlisted', 'Waitlisted'], ['cancelled', 'Cancelled'], ['rejected', 'Removed']];
  const frozen = ['completed', 'results_published', 'certificates_issued', 'cancelled'].includes(event.status);

  return (
    <Card>
      <div className="flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Registration status">
          {tabs.map(([v, l]) => (
            <button key={v} role="tab" aria-selected={status === v} onClick={() => { setStatus(v); setPage(1); }} className={cn('rounded-full border px-3 py-1 text-sm', status === v ? 'border-primary bg-primary text-primary-foreground' : 'bg-card text-muted-foreground hover:text-foreground')}>
              {l}{v && summary[v] !== undefined ? ` · ${summary[v]}` : ''}
            </button>
          ))}
        </div>
        <Input className="sm:max-w-xs" placeholder="Search name, email or roll number" aria-label="Search registrations" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
      </div>
      {q.isLoading ? <TableSkeleton /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.data.length === 0 ? <EmptyState title="No registrations" description={status || search ? 'Nothing matches this filter.' : 'Nobody has registered yet.'} /> : (
        <>
          <Table>
            <THead><TR><TH>Participant</TH><TH>College</TH><TH>Team</TH><TH>Status</TH><TH>Registered</TH><TH className="text-right">Actions</TH></TR></THead>
            <TBody>
              {q.data!.data.map((r) => (
                <TR key={r.id}>
                  <TD><p className="font-medium">{r.user?.name ?? 'Unknown'}</p><p className="text-xs text-muted-foreground">{r.user?.email}{r.user?.rollNumber ? ` · ${r.user.rollNumber}` : ''}</p></TD>
                  <TD className="text-sm">{r.user?.college ?? 'Independent'}</TD>
                  <TD className="text-sm">{r.team?.name ?? '—'}</TD>
                  <TD><StatusBadge status={r.status} />{r.waitlistPosition && <span className="ml-2 text-xs text-muted-foreground">#{r.waitlistPosition}</span>}{r.cancellationReason && r.status !== 'confirmed' && <p className="mt-1 max-w-[180px] truncate text-xs text-muted-foreground" title={r.cancellationReason}>{r.cancellationReason}</p>}</TD>
                  <TD className="whitespace-nowrap text-xs">{fmtDateTime(r.registeredAt)}</TD>
                  <TD className="text-right">{['confirmed', 'waitlisted'].includes(r.status) && !frozen && <Button size="sm" variant="outline" onClick={() => setTarget(r)}>Remove</Button>}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <Pagination meta={q.data!.meta} onPage={setPage} />
        </>
      )}
      {target && <ConfirmDialog open onOpenChange={(o) => !o && setTarget(null)} title="Remove this registration?" confirmLabel="Remove" destructive loading={remove.isPending}
        description={`${target.user?.name} will lose their ${target.status === 'confirmed' ? 'seat (the next waitlisted person is promoted)' : 'place in the waitlist'}${target.team ? ', and will be removed from their team' : ''}. They cannot register again.`}
        reasonLabel="Reason (shared with the participant, optional)" onConfirm={(reason) => remove.mutate({ r: target, reason })} />}
    </Card>
  );
}

function Teams({ event }: { event: ManagedEvent }) {
  const q = useQuery({ queryKey: ['event-teams', event.id], queryFn: () => eventsApi.teams(event.id) });
  if (q.isLoading) return <Card><TableSkeleton rows={4} /></Card>;
  if (q.isError) return <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card>;
  const teams = q.data!.filter((t) => t.status !== 'disbanded');
  if (teams.length === 0) return <Card><EmptyState title="No teams yet" description="Teams appear here as students create them." /></Card>;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {teams.map((t) => (
        <Card key={t.id}>
          <CardHeader className="flex-row items-start justify-between gap-2"><div><CardTitle>{t.name}</CardTitle><p className="text-sm text-muted-foreground">Led by {t.leader?.name}</p></div><Badge variant={t.status === 'ready' ? 'success' : 'warning'}>{t.status === 'ready' ? 'Ready' : 'Forming'}</Badge></CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {t.members.filter((m) => ['accepted', 'invited'].includes(m.status)).map((m) => (
                <li key={m.userId} className="flex items-center justify-between py-1.5"><span>{m.name}<span className="ml-2 text-xs text-muted-foreground">{m.email}</span></span>{m.status === 'invited' && <Badge variant="muted">Invited</Badge>}</li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted-foreground">{t.acceptedCount} of {event.teamSize.max} places filled (minimum {event.teamSize.min})</p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export default function EventManage() {
  const { id = '' } = useParams();
  const [tab, setTab] = useState<'details' | 'registrations' | 'teams'>('details');
  const q = useQuery({ queryKey: ['event', id], queryFn: () => eventsApi.get(id) });

  if (q.isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-1/2" /><Skeleton className="h-24" /><Skeleton className="h-64" /></div>;
  if (q.isError) return <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card>;
  const e = q.data!;
  const tabs = [['details', 'Details'], ['registrations', `Registrations`], ...(e.participationType === 'team' ? [['teams', 'Teams']] : [])] as [typeof tab, string][];

  return (
    <>
      <PageHeader title={e.title} description={`${CATEGORY_LABELS[e.category]} · ${MODE_LABELS[e.mode]} · ${e.visibility === 'public' ? 'Public' : 'Private to your college'}`} actions={<Badge variant={STATUS_TONE[e.status]} className="h-fit px-3 py-1 text-sm">{STATUS_LABELS[e.status]}</Badge>} />
      {e.status === 'rejected' && e.rejectionReason && (
        <div role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-900"><b>The approver asked for changes:</b> {e.rejectionReason}</div>
      )}
      <div className="mb-6"><Lifecycle event={e} /></div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Confirmed" value={e.confirmedCount} hint={e.capacity ? `of ${e.capacity} seats` : 'Unlimited seats'} />
        <StatCard label="Waitlisted" value={e.waitlistCount} hint="Promoted automatically" />
        <StatCard label="Seats left" value={e.capacity ? Math.max(0, e.capacity - e.confirmedCount) : '∞'} />
        <StatCard label="Participation" value={e.participationType === 'team' ? 'Teams' : 'Solo'} hint={e.participationType === 'team' ? `${e.teamSize.min}–${e.teamSize.max} per team` : undefined} />
      </div>

      <div className="mb-4 flex gap-1 border-b" role="tablist">
        {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('-mb-px border-b-2 px-4 py-2 text-sm font-medium', tab === k ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}>{l}</button>)}
      </div>

      {tab === 'registrations' && <Registrations event={e} />}
      {tab === 'teams' && <Teams event={e} />}
      {tab === 'details' && (
        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          <Card>
            <CardHeader><CardTitle>About</CardTitle></CardHeader>
            <CardContent className="space-y-4 text-sm">
              <p className="whitespace-pre-wrap text-muted-foreground">{e.description || 'No description yet.'}</p>
              <dl className="grid grid-cols-[130px_1fr] gap-y-3">
                <dt className="text-muted-foreground">When</dt><dd>{fmtRange(e.startAt, e.endAt)}</dd>
                <dt className="text-muted-foreground">Registration</dt><dd>{fmtDateTime(e.registrationOpensAt)} → {fmtDateTime(e.registrationClosesAt)}</dd>
                {e.mode !== 'online' && (<><dt className="text-muted-foreground">Venue</dt><dd>{e.venue?.name ?? '—'}{e.venue?.address ? `, ${e.venue.address}` : ''}</dd></>)}
                {e.mode !== 'offline' && (<><dt className="text-muted-foreground">Meeting link</dt><dd className="break-all">{e.meetingUrl ?? '—'}</dd></>)}
                <dt className="text-muted-foreground">Eligibility</dt><dd>{e.eligibleCollegeIds.length ? `${e.eligibleCollegeIds.length} selected college(s) plus yours` : e.allowExternalColleges ? 'Any college' : 'Your college only'}</dd>
                <dt className="text-muted-foreground">Organizers</dt><dd>{e.organizerIds.map((o) => (typeof o === 'string' ? o : o.name)).join(', ') || '—'}</dd>
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>History</CardTitle></CardHeader>
            <CardContent>
              <ol className="space-y-3 border-l pl-4">
                {[...e.statusHistory].reverse().map((h, i) => (
                  <li key={i} className="relative text-sm">
                    <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-primary" aria-hidden />
                    <p className="font-medium">{STATUS_LABELS[h.to as keyof typeof STATUS_LABELS] ?? titleCase(h.to)}</p>
                    <p className="text-xs text-muted-foreground">{fmtDateTime(h.at)}</p>
                    {h.note && <p className="mt-0.5 text-muted-foreground">“{h.note}”</p>}
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
