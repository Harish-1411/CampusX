import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ConfirmDialog, EmptyState, ErrorState, PageHeader, TableSkeleton } from '@/components/common';
import { errorMessage } from '@/lib/api';
import { teamsApi } from '@/services';
import type { TeamView } from '@/types/api';

function TeamCard({ team }: { team: TeamView }) {
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [confirm, setConfirm] = useState<'leave' | 'disband' | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['my-teams'] }); qc.invalidateQueries({ queryKey: ['my-regs'] }); qc.invalidateQueries({ queryKey: ['catalog-event'] }); };
  const fail = (e: unknown) => { toast.error(errorMessage(e)); setConfirm(null); };

  const invite = useMutation({ mutationFn: () => teamsApi.invite(team.id, email.trim()), onSuccess: () => { toast.success('Invitation sent'); setEmail(''); refresh(); }, onError: fail });
  const kick = useMutation({ mutationFn: (userId: string) => teamsApi.removeMember(team.id, userId), onSuccess: () => { toast.success('Member removed'); refresh(); }, onError: fail });
  const regen = useMutation({ mutationFn: () => teamsApi.regenerateCode(team.id), onSuccess: () => { toast.success('New join code generated'); refresh(); }, onError: fail });
  const leave = useMutation({ mutationFn: () => teamsApi.leave(team.id), onSuccess: () => { toast.success('You left the team'); setConfirm(null); refresh(); }, onError: fail });
  const disband = useMutation({ mutationFn: () => teamsApi.disband(team.id), onSuccess: () => { toast.success('Team disbanded'); setConfirm(null); refresh(); }, onError: fail });

  const min = team.event.teamSize?.min ?? 1;
  const max = team.event.teamSize?.max ?? 1;
  const frozen = !['registration_open', 'published', 'approved'].includes(team.event.status ?? '');
  const copy = async () => { if (team.joinCode) { await navigator.clipboard?.writeText(team.joinCode); toast.success('Join code copied'); } };

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-2">
        <div>
          <CardTitle className="text-lg">{team.name}</CardTitle>
          <p className="text-sm text-muted-foreground">{team.event.slug ? <Link to={`/events/${team.event.slug}`} className="hover:text-primary hover:underline">{team.event.title}</Link> : team.event.title} · Led by {team.leader?.name}</p>
        </div>
        <Badge variant={team.status === 'ready' ? 'success' : 'warning'}>{team.status === 'ready' ? 'Ready' : `Needs ${Math.max(0, min - team.acceptedCount)} more`}</Badge>
      </CardHeader>
      <CardContent className="space-y-5">
        <ul className="divide-y rounded-md border text-sm">
          {team.members.filter((m) => ['accepted', 'invited'].includes(m.status)).map((m) => (
            <li key={m.userId} className="flex items-center justify-between gap-2 px-3 py-2">
              <span className="min-w-0 truncate">{m.name}{m.email && <span className="ml-2 text-xs text-muted-foreground">{m.email}</span>}{m.userId === team.leader?.id && <span className="ml-2 text-xs text-primary">Leader</span>}</span>
              <span className="flex shrink-0 items-center gap-2">
                {m.status === 'invited' && <Badge variant="muted">Invited</Badge>}
                {team.isLeader && m.userId !== team.leader?.id && !frozen && <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" loading={kick.isPending && kick.variables === m.userId} onClick={() => kick.mutate(m.userId)}>Remove</Button>}
              </span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">{team.acceptedCount} of {max} places filled · minimum {min}</p>

        {team.isLeader && !frozen && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="mb-1.5 text-sm font-medium">Join code</p>
              <div className="flex items-center gap-2">
                <code className="rounded-md border bg-secondary px-3 py-2 font-mono text-base tracking-[0.2em]">{team.joinCode}</code>
                <Button size="icon" variant="outline" onClick={copy} aria-label="Copy join code"><Copy className="h-4 w-4" /></Button>
                <Button size="icon" variant="outline" loading={regen.isPending} onClick={() => regen.mutate()} aria-label="Generate a new code"><RefreshCw className="h-4 w-4" /></Button>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Anyone eligible with this code can join. Generate a new one to stop sharing.</p>
            </div>
            <form onSubmit={(e) => { e.preventDefault(); invite.mutate(); }}>
              <label htmlFor={`inv-${team.id}`} className="mb-1.5 block text-sm font-medium">Invite by email</label>
              <div className="flex gap-2"><Input id={`inv-${team.id}`} type="email" placeholder="classmate@college.edu" value={email} onChange={(e) => setEmail(e.target.value)} required /><Button type="submit" loading={invite.isPending}>Invite</Button></div>
            </form>
          </div>
        )}

        <div className="flex justify-end border-t pt-4">
          {frozen ? <p className="text-sm text-muted-foreground">The team is locked because the event has started.</p>
            : team.isLeader ? <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => setConfirm('disband')}>Disband team</Button>
            : <Button variant="outline" onClick={() => setConfirm('leave')}>Leave team</Button>}
        </div>
      </CardContent>
      <ConfirmDialog open={confirm === 'leave'} onOpenChange={(o) => !o && setConfirm(null)} title="Leave this team?" description="Your registration is cancelled and your seat is released." confirmLabel="Leave team" destructive loading={leave.isPending} onConfirm={() => leave.mutate()} />
      <ConfirmDialog open={confirm === 'disband'} onOpenChange={(o) => !o && setConfirm(null)} title="Disband this team?" description="Every member's registration is cancelled and the join code stops working." confirmLabel="Disband team" destructive loading={disband.isPending} onConfirm={() => disband.mutate()} />
    </Card>
  );
}

export default function MyTeams() {
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const q = useQuery({ queryKey: ['my-teams'], queryFn: teamsApi.mine });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['my-teams'] }); qc.invalidateQueries({ queryKey: ['my-regs'] }); };
  const join = useMutation({ mutationFn: () => teamsApi.join(code.trim()), onSuccess: (r) => { toast.success(`Joined ${r.team.name}${r.outcome === 'waitlisted' ? ' (waitlisted)' : ''}`); setCode(''); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const respond = useMutation({
    mutationFn: ({ id, accept }: { id: string; accept: boolean }) => teamsApi.respond(id, accept),
    onSuccess: (_d, v) => { toast.success(v.accept ? 'Invitation accepted' : 'Invitation declined'); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const invitations = (q.data ?? []).filter((t) => t.myStatus === 'invited');
  const teams = (q.data ?? []).filter((t) => t.myStatus === 'accepted');

  return (
    <>
      <PageHeader title="My teams" description="Teams you lead or belong to, and invitations waiting for your answer." />
      {invitations.length > 0 && (
        <Card className="mb-6 border-primary/40">
          <CardHeader><CardTitle>Invitations ({invitations.length})</CardTitle></CardHeader>
          <CardContent>
            <ul className="divide-y">
              {invitations.map((t) => (
                <li key={t.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div><p className="font-medium">{t.name}</p><p className="text-sm text-muted-foreground">{t.event.title} · led by {t.leader?.name}</p></div>
                  <div className="flex gap-2"><Button size="sm" loading={respond.isPending && respond.variables?.id === t.id && respond.variables.accept} onClick={() => respond.mutate({ id: t.id, accept: true })}>Accept</Button><Button size="sm" variant="outline" onClick={() => respond.mutate({ id: t.id, accept: false })}>Decline</Button></div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      <Card className="mb-6">
        <CardContent className="pt-5">
          <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); join.mutate(); }}>
            <div className="flex-1"><label htmlFor="code" className="mb-1.5 block text-sm font-medium">Join a team with a code</label><Input id="code" className="font-mono uppercase tracking-widest" placeholder="ABCD2345" value={code} onChange={(e) => setCode(e.target.value)} maxLength={12} /></div>
            <Button type="submit" loading={join.isPending} disabled={code.trim().length < 6}>Join team</Button>
          </form>
        </CardContent>
      </Card>
      {q.isLoading ? <Card><TableSkeleton rows={3} /></Card> : q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : teams.length === 0 ? (
        <Card><EmptyState title="You are not in any team yet" description="Find a team event, then create a team or join one with a code." action={<Button asChild><Link to="/events?participation=team">Find team events</Link></Button>} /></Card>
      ) : <div className="space-y-4">{teams.map((t) => <TeamCard key={t.id} team={t} />)}</div>}
    </>
  );
}
