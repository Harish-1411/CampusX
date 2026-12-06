import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, CalendarClock, ExternalLink, Globe, MapPin, ShieldCheck, Users, MessageSquare } from 'lucide-react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ConfirmDialog, ErrorState, FormError } from '@/components/common';
import { SeatMeter } from '@/components/common/EventCard';
import { useAuth } from '@/features/auth/AuthContext';
import { ApiError, errorMessage } from '@/lib/api';
import { CATEGORY_LABELS, MODE_LABELS, fmtDateTime, fmtRange, registrationState } from '@/lib/events';
import { catalogApi, registrationsApi, teamsApi } from '@/services';
import type { Conflict, EventDetail as Detail } from '@/types/api';

function RegistrationPanel({ event }: { event: Detail }) {
  const { status: authStatus } = useAuth();
  const location = useLocation();
  const qc = useQueryClient();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [teamName, setTeamName] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { viewer } = event;
  const isTeam = event.participationType === 'team';

  const refresh = () => { qc.invalidateQueries({ queryKey: ['catalog-event'] }); qc.invalidateQueries({ queryKey: ['catalog'] }); qc.invalidateQueries({ queryKey: ['my-regs'] }); qc.invalidateQueries({ queryKey: ['my-teams'] }); };
  const fail = (e: unknown) => { setError(errorMessage(e)); if (e instanceof ApiError && ['ALREADY_REGISTERED', 'REGISTRATION_CLOSED'].includes(e.code)) refresh(); };

  const register = useMutation({
    mutationFn: () => registrationsApi.register(event.id),
    onSuccess: (r) => {
      setError(null); setConflicts(r.conflicts); refresh();
      toast.success(r.outcome === 'confirmed' ? 'You are registered!' : `Added to the waitlist (position ${r.waitlistPosition})`);
    },
    onError: fail,
  });
  const cancel = useMutation({
    mutationFn: () => registrationsApi.cancel(viewer.registration!.id),
    onSuccess: () => { setConfirmCancel(false); setConflicts([]); refresh(); toast.success('Registration cancelled'); },
    onError: (e) => { setConfirmCancel(false); fail(e); },
  });
  const createTeam = useMutation({
    mutationFn: () => teamsApi.create({ eventId: event.id, name: teamName.trim() }),
    onSuccess: () => { setError(null); setTeamName(''); refresh(); toast.success('Team created. Share your join code from My teams.'); },
    onError: fail,
  });
  const join = useMutation({
    mutationFn: () => teamsApi.join(code.trim()),
    onSuccess: (r) => { setError(null); setCode(''); refresh(); toast.success(r.outcome === 'confirmed' ? `You joined ${r.team.name}` : `You joined ${r.team.name} (waitlisted)`); },
    onError: fail,
  });

  if (authStatus !== 'authenticated') {
    return (
      <>
        <p className="text-sm text-muted-foreground">Sign in with your student account to register for this event.</p>
        <Button asChild className="mt-4 w-full"><Link to="/login" state={{ from: location.pathname }}>Sign in to register</Link></Button>
        <p className="mt-3 text-center text-sm text-muted-foreground">No account? <Link to="/register" className="font-medium text-primary hover:underline">Create one</Link></p>
      </>
    );
  }
  if (viewer.canManage) {
    return <Button asChild variant="outline" className="w-full"><Link to={`/app/events/${event.id}`}>Manage this event</Link></Button>;
  }

  const reg = viewer.registration;
  if (reg && (reg.status === 'confirmed' || reg.status === 'waitlisted')) {
    return (
      <div className="space-y-3">
        <div role="status" className={reg.status === 'confirmed' ? 'rounded-md bg-green-50 p-3 text-sm text-green-900' : 'rounded-md bg-amber-50 p-3 text-sm text-amber-900'}>
          {reg.status === 'confirmed' ? <><b>You're registered.</b> See you there!</> : <><b>You're on the waitlist</b> at position {reg.waitlistPosition}. You'll be confirmed automatically if a seat opens.</>}
        </div>
        {reg.status === 'confirmed' && ['published', 'registration_open', 'ongoing', 'completed', 'results_published', 'certificates_issued'].includes(event.status) && <Link to={`/app/messages?event=${event.id}`} className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"><MessageSquare className="h-4 w-4" aria-hidden /> Open the event chat</Link>}
        {viewer.team && <p className="text-sm text-muted-foreground">Team: <b className="text-foreground">{viewer.team.name}</b> · <Link to="/app/teams" className="text-primary hover:underline">Manage team</Link></p>}
        {conflicts.length > 0 && (
          <div role="alert" className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <div><b>Schedule clash.</b> This overlaps with: {conflicts.map((c) => <Link key={c.id} to={`/events/${c.slug}`} className="underline">{c.title}</Link>).reduce<React.ReactNode[]>((a, c, i) => (i ? [...a, ', ', c] : [c]), [])}</div>
          </div>
        )}
        <FormError message={error} />
        {!reg.teamId && ['published', 'registration_open', 'approved'].includes(event.status) && (
          <Button variant="outline" className="w-full" onClick={() => setConfirmCancel(true)}>Cancel registration</Button>
        )}
        <ConfirmDialog open={confirmCancel} onOpenChange={setConfirmCancel} title="Cancel your registration?" description={reg.status === 'confirmed' ? 'Your seat will be offered to the next person on the waitlist.' : 'You will lose your place in the waitlist queue.'} confirmLabel="Cancel registration" destructive loading={cancel.isPending} onConfirm={() => cancel.mutate()} />
      </div>
    );
  }

  if (!viewer.eligibility.ok) {
    return <div role="status" className="rounded-md bg-secondary p-3 text-sm text-muted-foreground">{viewer.eligibility.message}</div>;
  }

  const closedNote = reg && (reg.status === 'cancelled' || reg.status === 'rejected');
  const action = event.isFull ? 'Join the waitlist' : 'Register now';
  return (
    <div className="space-y-4">
      {closedNote && <p className="rounded-md bg-secondary p-3 text-sm text-muted-foreground">{reg.status === 'rejected' ? 'The organizers removed your earlier registration.' : 'You cancelled your earlier registration.'}</p>}
      <FormError message={error} />
      {!isTeam ? (
        <Button className="w-full" size="lg" loading={register.isPending} disabled={reg?.status === 'rejected'} onClick={() => { setError(null); register.mutate(); }}>{action}</Button>
      ) : (
        <>
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); setError(null); createTeam.mutate(); }}>
            <label htmlFor="team-name" className="text-sm font-medium">Create a team</label>
            <Input id="team-name" placeholder="Team name" value={teamName} onChange={(e) => setTeamName(e.target.value)} minLength={2} maxLength={60} required />
            <Button type="submit" className="w-full" loading={createTeam.isPending} disabled={teamName.trim().length < 2}>{event.isFull ? 'Create team (waitlist)' : 'Create team & register'}</Button>
          </form>
          <div className="flex items-center gap-3 text-xs text-muted-foreground"><span className="h-px flex-1 bg-border" />or<span className="h-px flex-1 bg-border" /></div>
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); setError(null); join.mutate(); }}>
            <label htmlFor="join-code" className="text-sm font-medium">Join with a code</label>
            <Input id="join-code" className="font-mono uppercase tracking-widest" placeholder="ABCD2345" value={code} onChange={(e) => setCode(e.target.value)} maxLength={12} />
            <Button type="submit" variant="outline" className="w-full" loading={join.isPending} disabled={code.trim().length < 6}>Join team</Button>
          </form>
        </>
      )}
    </div>
  );
}

function Fact({ icon: Icon, label, children }: { icon: typeof Globe; label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 text-sm"><p className="text-xs text-muted-foreground">{label}</p><div className="font-medium">{children}</div></div>
    </div>
  );
}

export default function EventDetail() {
  const { slug = '' } = useParams();
  const { user } = useAuth();
  const q = useQuery({ queryKey: ['catalog-event', slug, user?.id], queryFn: () => catalogApi.get(slug), retry: false });

  if (q.isLoading) return <div className="container space-y-4 py-10"><Skeleton className="h-8 w-1/2" /><Skeleton className="h-4 w-1/3" /><div className="grid gap-6 lg:grid-cols-[1fr_360px]"><Skeleton className="h-96" /><Skeleton className="h-72" /></div></div>;
  if (q.isError) {
    const notFound = q.error instanceof ApiError && q.error.status === 404;
    return (
      <div className="container py-16">
        {notFound ? (
          <div className="mx-auto max-w-md text-center"><h1 className="text-2xl font-semibold">Event not found</h1><p className="mt-2 text-muted-foreground">It may have been cancelled, or it may be private to another college.</p><Button asChild className="mt-6"><Link to="/events">Browse events</Link></Button></div>
        ) : <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      </div>
    );
  }

  const e = q.data!;
  const state = registrationState(e);
  const eligibleText = e.eligibleColleges.length > 0 ? `Open to students of ${e.college?.name ?? 'the host college'} and ${e.eligibleColleges.map((c) => c.name).join(', ')}.` : e.visibility === 'private' ? `Only for students of ${e.college?.name ?? 'the host college'}.` : e.allowExternalColleges ? 'Open to students of any college, including independent students.' : `Only for students of ${e.college?.name ?? 'the host college'}.`;

  return (
    <div className="container py-8">
      <Link to="/events" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> All events</Link>
      <header className="mt-4 max-w-3xl">
        <div className="flex flex-wrap items-center gap-2">
          <Badge>{CATEGORY_LABELS[e.category]}</Badge>
          <Badge variant={state.tone}>{state.label}</Badge>
          {e.visibility === 'private' && <Badge variant="muted">Private to your college</Badge>}
        </div>
        <h1 className="mt-3 text-3xl font-semibold leading-tight sm:text-4xl">{e.title}</h1>
        <p className="mt-2 text-muted-foreground">Hosted by <b className="text-foreground">{e.college?.name}</b></p>
      </header>

      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-8">
          {e.bannerUrl && <img src={e.bannerUrl} alt="" className="max-h-72 w-full rounded-lg border object-cover" />}
          <section aria-labelledby="about"><h2 id="about" className="text-lg font-semibold">About this event</h2><p className="mt-2 whitespace-pre-wrap leading-relaxed text-muted-foreground">{e.description || 'No description provided.'}</p></section>
          <section aria-labelledby="who"><h2 id="who" className="text-lg font-semibold">Who can join</h2><p className="mt-2 flex gap-2 text-muted-foreground"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{eligibleText}</p>
            {e.participationType === 'team' && e.teamSize && <p className="mt-2 flex gap-2 text-muted-foreground"><Users className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />Team event: teams of {e.teamSize.min === e.teamSize.max ? e.teamSize.max : `${e.teamSize.min} to ${e.teamSize.max}`} students. Every member registers and takes one seat.</p>}
          </section>
          {e.tags.length > 0 && <div className="flex flex-wrap gap-2">{e.tags.map((t) => <span key={t} className="rounded-full bg-secondary px-2.5 py-0.5 text-xs text-muted-foreground">#{t}</span>)}</div>}
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <div className="rounded-lg border bg-card p-5">
            <div className="mb-4"><SeatMeter event={e} /></div>
            <RegistrationPanel event={e} />
          </div>
          <div className="space-y-4 rounded-lg border bg-card p-5">
            <Fact icon={CalendarClock} label="When">{fmtRange(e.startAt, e.endAt)}</Fact>
            <Fact icon={CalendarClock} label="Registration">{fmtDateTime(e.registrationOpensAt)} → {fmtDateTime(e.registrationClosesAt)}</Fact>
            <Fact icon={e.mode === 'online' ? Globe : MapPin} label={MODE_LABELS[e.mode]}>
              {e.mode !== 'online' && (e.venue.name ? <>{e.venue.name}{e.venue.address && <span className="block font-normal text-muted-foreground">{e.venue.address}</span>}</> : 'Venue to be announced')}
              {e.mode !== 'offline' && (e.meetingUrl ? <a href={e.meetingUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">Join link <ExternalLink className="h-3 w-3" /></a> : <span className="block font-normal text-muted-foreground">Meeting link is shared with registered participants</span>)}
            </Fact>
          </div>
        </aside>
      </div>
    </div>
  );
}
