import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, BellOff, Bell, Crown, Flag, LogOut, ShieldCheck, UserMinus, UserPlus, VolumeX, Volume2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { MUTE_OPTIONS, POSTING_POLICIES, type MuteOption } from '@campusx/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ConfirmDialog, EmptyState, ErrorState } from '@/components/common';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage } from '@/lib/api';
import { chatApi, type Conversation, type Member, type Report } from '@/lib/chat';
import { useChatStore } from '@/lib/chat-store';
import { fmtDateTime } from '@/lib/events';
import { useDebounced } from '@/hooks/useDebounced';
import { titleCase } from '@/lib/utils';
import { chatKeys } from './ChatRealtime';
import { Avatar, CloseButton } from './chat-ui';

const MUTE_LABEL: Record<MuteOption, string> = { off: 'Unmuted', '1h': 'Mute for 1 hour', '8h': 'Mute for 8 hours', '1w': 'Mute for 1 week', forever: 'Mute until I turn it back on' };
const Section = ({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) => (
  <section className="border-b px-4 py-4"><div className="mb-2 flex items-center justify-between"><h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>{action}</div>{children}</section>
);

export function DetailsPanel({ conversationId, onClose, onLeft }: { conversationId: string; onClose: () => void; onLeft: () => void }) {
  const qc = useQueryClient();
  const conv = useQuery({ queryKey: chatKeys.conversation(conversationId), queryFn: () => chatApi.conversation(conversationId) });
  const [leaving, setLeaving] = useState(false); const [adding, setAdding] = useState(false);
  const refresh = () => { void qc.invalidateQueries({ queryKey: chatKeys.conversation(conversationId) }); void qc.invalidateQueries({ queryKey: chatKeys.conversations }); };
  const mine = useMutation({ mutationFn: (b: { mute?: MuteOption; archived?: boolean }) => chatApi.updateMine(conversationId, b), onSuccess: (_c, b) => { refresh(); toast.success(b.archived !== undefined ? (b.archived ? 'Conversation archived' : 'Conversation restored') : b.mute === 'off' ? 'Notifications on' : 'Conversation muted'); }, onError: (e) => toast.error(errorMessage(e)) });
  const leave = useMutation({ mutationFn: () => chatApi.leave(conversationId), onSuccess: () => { toast.success('You left the conversation'); refresh(); onLeft(); }, onError: (e) => toast.error(errorMessage(e)) });

  if (conv.isLoading) return <aside aria-label="Conversation details" className="space-y-3 p-4"><Skeleton className="h-6 w-1/2" /><Skeleton className="h-20 w-full" /><Skeleton className="h-32 w-full" /></aside>;
  if (conv.isError || !conv.data) return <aside aria-label="Conversation details"><ErrorState error={conv.error} onRetry={() => void conv.refetch()} /></aside>;
  const c = conv.data;
  const muted = !!c.mutedUntil;
  const canLeave = c.type === 'channel' || (c.type === 'event' && !c.isModerator);

  return (
    <aside aria-label="Conversation details" className="flex h-full min-h-0 w-full flex-col overflow-y-auto border-l bg-card lg:w-80 lg:shrink-0">
      <div className="flex items-center justify-between border-b px-4 py-3"><h2 className="font-display font-semibold">Details</h2><CloseButton onClick={onClose} label="Close details" /></div>
      <Section title="About">
        <p className="font-medium">{c.name}</p>
        <p className="mt-0.5 text-sm text-muted-foreground">{c.type === 'direct' ? titleCase(c.direct?.role ?? '') : c.description ?? (c.type === 'event' ? 'Group chat for this event' : 'College channel')}</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Badge variant="muted">{titleCase(c.type)}</Badge>
          {c.status === 'closed' && <Badge variant="warning">Closed</Badge>}
          {c.postingPolicy === 'admins_only' && c.type !== 'direct' && <Badge variant="warning">Announcements only</Badge>}
          {c.type !== 'direct' && c.memberCount !== undefined && <Badge>{c.memberCount} {c.memberCount === 1 ? 'member' : 'members'}</Badge>}
        </div>
        {c.event && <div className="mt-3 rounded-md border bg-secondary/40 p-3 text-sm"><Link to={`/events/${c.event.slug}`} className="font-medium text-primary hover:underline">{c.event.title}</Link><p className="mt-1 text-xs text-muted-foreground">{fmtDateTime(c.event.startAt)}{c.event.venue ? ` · ${c.event.venue}` : ''}</p></div>}
      </Section>

      <Section title="Notifications">
        <Label htmlFor="mute-select" className="sr-only">Mute notifications</Label>
        <div className="flex items-center gap-2">{muted ? <BellOff className="h-4 w-4 text-muted-foreground" aria-hidden /> : <Bell className="h-4 w-4 text-muted-foreground" aria-hidden />}
          <Select id="mute-select" value={muted ? 'forever' : 'off'} disabled={mine.isPending} onChange={(e) => mine.mutate({ mute: e.target.value as MuteOption })} aria-label="Mute notifications">
            {muted && <option value="forever">Muted{c.mutedUntil && new Date(c.mutedUntil).getFullYear() < 3000 ? ` until ${fmtDateTime(c.mutedUntil)}` : ''}</option>}
            {MUTE_OPTIONS.map((o) => (o === 'forever' && muted ? null : <option key={o} value={o}>{MUTE_LABEL[o]}</option>))}
          </Select></div>
        <p className="mt-1.5 text-xs text-muted-foreground">Muted conversations stay in your inbox but do not alert you. <Link to="/app/notifications/preferences" className="text-primary hover:underline">All notification settings</Link></p>
        <Button variant="outline" size="sm" className="mt-3 w-full" onClick={() => mine.mutate({ archived: !c.archived })} loading={mine.isPending}>{c.archived ? <><ArchiveRestore className="h-4 w-4" aria-hidden /> Restore to inbox</> : <><Archive className="h-4 w-4" aria-hidden /> Archive conversation</>}</Button>
      </Section>

      {c.isModerator && c.type !== 'direct' && <SettingsSection c={c} onSaved={refresh} />}
      {c.type !== 'direct' && <Members c={c} onAdd={() => setAdding(true)} />}
      {c.isModerator && c.type !== 'direct' && <Reports conversationId={c.id} />}

      {canLeave && <div className="px-4 py-4"><Button variant="outline" className="w-full text-destructive" onClick={() => setLeaving(true)}><LogOut className="h-4 w-4" aria-hidden /> Leave {c.type === 'event' ? 'event chat' : 'channel'}</Button></div>}
      <ConfirmDialog open={leaving} onOpenChange={setLeaving} title={`Leave ${c.name}?`} description={c.type === 'event' ? 'You will stop receiving messages. You can join again from “New → Event chats” while you are still registered.' : 'You will stop receiving messages. You can rejoin public channels later from “New → Channels”.'} confirmLabel="Leave" destructive loading={leave.isPending} onConfirm={() => leave.mutate()} />
      {adding && <AddMembers c={c} onClose={() => setAdding(false)} />}
    </aside>
  );
}

function SettingsSection({ c, onSaved }: { c: Conversation; onSaved: () => void }) {
  const [name, setName] = useState(c.name); const [desc, setDesc] = useState(c.description ?? '');
  const isChannel = c.type === 'channel';
  const save = useMutation({ mutationFn: (b: Record<string, unknown>) => chatApi.update(c.id, b), onSuccess: () => { toast.success('Settings saved'); onSaved(); }, onError: (e) => toast.error(errorMessage(e)) });
  const p = c.eventPolicy;
  return (
    <Section title="Moderation settings">
      <div className="space-y-3">
        {isChannel && <div><Label htmlFor="set-name">Channel name</Label><Input id="set-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></div>}
        <div><Label htmlFor="set-desc">Description</Label><Textarea id="set-desc" className="min-h-[64px]" value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={500} /></div>
        <Button size="sm" loading={save.isPending} disabled={(isChannel ? name.trim().length < 2 : false) || (name === c.name && desc === (c.description ?? ''))} onClick={() => save.mutate({ ...(isChannel && name !== c.name ? { name: name.trim() } : {}), description: desc.trim() })}>Save details</Button>
        <div><Label htmlFor="set-policy">Who can post</Label>
          <Select id="set-policy" value={c.postingPolicy} onChange={(e) => save.mutate({ postingPolicy: e.target.value })}>{POSTING_POLICIES.map((x) => <option key={x} value={x}>{x === 'everyone' ? 'Everyone' : 'Organizers and admins only'}</option>)}</Select></div>
        <label className="flex items-center justify-between gap-3 text-sm"><span>Conversation open</span><input type="checkbox" role="switch" checked={c.status === 'active'} onChange={(e) => save.mutate({ status: e.target.checked ? 'active' : 'closed' })} aria-label="Conversation open" /></label>
        {p && <>
          <label className="flex items-center justify-between gap-3 text-sm"><span>Let waitlisted people join</span><input type="checkbox" role="switch" checked={p.allowWaitlisted} onChange={(e) => save.mutate({ eventPolicy: { allowWaitlisted: e.target.checked } })} aria-label="Let waitlisted people join" /></label>
          <div><Label htmlFor="set-cancel">If the event is cancelled</Label><Select id="set-cancel" value={p.postCancel} onChange={(e) => save.mutate({ eventPolicy: { postCancel: e.target.value } })}><option value="revoke">Remove participants’ access</option><option value="read_only">Keep a read-only archive</option></Select></div>
          <div><Label htmlFor="set-lock">Participants can post until</Label><Select id="set-lock" value={String(p.lockAfterDays ?? 'never')} onChange={(e) => save.mutate({ eventPolicy: { lockAfterDays: e.target.value === 'never' ? null : Number(e.target.value) } })}><option value="0">The event ends</option><option value="1">1 day after it ends</option><option value="7">7 days after it ends</option><option value="30">30 days after it ends</option><option value="never">Never lock</option></Select></div>
        </>}
      </div>
    </Section>
  );
}

function Members({ c, onAdd }: { c: Conversation; onAdd: () => void }) {
  const qc = useQueryClient();
  const [q, setQ] = useState(''); const search = useDebounced(q, 250); const [page, setPage] = useState(1);
  const [removing, setRemoving] = useState<Member | null>(null); const [silencing, setSilencing] = useState<Member | null>(null);
  const presence = useChatStore((s) => s.presence);
  const members = useQuery({ queryKey: [...chatKeys.members(c.id), search, page], queryFn: () => chatApi.members(c.id, { q: search || undefined, page, limit: 20 }) });
  const refresh = () => { void qc.invalidateQueries({ queryKey: chatKeys.members(c.id) }); void qc.invalidateQueries({ queryKey: chatKeys.conversation(c.id) }); };
  const err = (e: unknown) => toast.error(errorMessage(e));
  const remove = useMutation({ mutationFn: (m: Member) => chatApi.removeMember(c.id, m.userId), onSuccess: () => { toast.success('Member removed'); setRemoving(null); refresh(); }, onError: err });
  const role = useMutation({ mutationFn: (m: Member) => chatApi.setRole(c.id, m.userId, m.role === 'moderator' ? 'member' : 'moderator'), onSuccess: refresh, onError: err });
  const unsilence = useMutation({ mutationFn: (m: Member) => chatApi.unsilence(c.id, m.userId), onSuccess: () => { toast.success('Member can post again'); refresh(); }, onError: err });
  const silence = useMutation({ mutationFn: ({ m, minutes }: { m: Member; minutes: number }) => chatApi.silence(c.id, m.userId, minutes), onSuccess: () => { toast.success('Member muted'); setSilencing(null); refresh(); }, onError: err });

  return (
    <Section title={`Members${c.memberCount !== undefined ? ` (${c.memberCount})` : ''}`} action={c.isModerator && c.status === 'active' ? <Button size="sm" variant="outline" onClick={onAdd}><UserPlus className="h-4 w-4" aria-hidden /> {c.type === 'event' ? 'Add back' : 'Invite'}</Button> : undefined}>
      <Input type="search" aria-label="Search members" placeholder="Search members" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} className="mb-2 h-9" />
      {members.isLoading ? <div className="space-y-2"><Skeleton className="h-9 w-full" /><Skeleton className="h-9 w-full" /></div>
        : members.isError ? <ErrorState error={members.error} onRetry={() => void members.refetch()} />
        : members.data!.items.length === 0 ? <p className="py-3 text-center text-sm text-muted-foreground">No members match.</p>
        : <ul className="divide-y" aria-label="Members">{members.data!.items.map((m) => {
          const live = presence[m.userId]; const online = live ? live.online : m.online;
          return (
            <li key={m.userId} className="flex items-center gap-2 py-2">
              <Avatar name={m.name} size="sm" online={online} />
              <span className="min-w-0 flex-1"><span className="flex items-center gap-1 truncate text-sm font-medium">{m.name}{m.isMe && <span className="text-xs font-normal text-muted-foreground">(you)</span>}{m.role === 'owner' && <Crown className="h-3.5 w-3.5 text-amber-500" aria-label="Owner" />}{m.role === 'moderator' && <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-label="Moderator" />}</span>
                <span className="block truncate text-xs text-muted-foreground">{titleCase(m.userRole)}{m.external ? ' · other college' : ''}{m.silenced ? ' · muted' : ''}</span></span>
              {c.isModerator && !m.isMe && m.role !== 'owner' && m.userRole !== 'college_admin' && (
                <span className="flex shrink-0 items-center">
                  {c.type === 'channel' && <button onClick={() => role.mutate(m)} aria-label={m.role === 'moderator' ? `Remove moderator role from ${m.name}` : `Make ${m.name} a moderator`} title={m.role === 'moderator' ? 'Remove moderator' : 'Make moderator'} className="rounded p-1.5 text-muted-foreground hover:bg-secondary"><ShieldCheck className="h-4 w-4" aria-hidden /></button>}
                  {m.silenced ? <button onClick={() => unsilence.mutate(m)} aria-label={`Allow ${m.name} to post`} title="Allow posting" className="rounded p-1.5 text-muted-foreground hover:bg-secondary"><Volume2 className="h-4 w-4" aria-hidden /></button>
                    : <button onClick={() => setSilencing(m)} aria-label={`Mute ${m.name}`} title="Mute member" className="rounded p-1.5 text-muted-foreground hover:bg-secondary"><VolumeX className="h-4 w-4" aria-hidden /></button>}
                  <button onClick={() => setRemoving(m)} aria-label={`Remove ${m.name}`} title="Remove" className="rounded p-1.5 text-destructive hover:bg-secondary"><UserMinus className="h-4 w-4" aria-hidden /></button>
                </span>)}
            </li>);
        })}</ul>}
      {members.data && members.data.meta.totalPages > 1 && <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground"><Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>Page {page} of {members.data.meta.totalPages}<Button variant="ghost" size="sm" disabled={page >= members.data.meta.totalPages} onClick={() => setPage(page + 1)}>Next</Button></div>}
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title={`Remove ${removing?.name}?`} description="They lose access to this conversation immediately. The action is recorded in the audit log." confirmLabel="Remove" destructive loading={remove.isPending} onConfirm={() => removing && remove.mutate(removing)} />
      <Dialog open={!!silencing} onOpenChange={(o) => !o && setSilencing(null)}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>Mute {silencing?.name}</DialogTitle><DialogDescription>They can still read the conversation but cannot post or react.</DialogDescription></DialogHeader>
        <div className="grid gap-2">{[[30, '30 minutes'], [240, '4 hours'], [1440, '1 day'], [10080, '1 week']].map(([min, label]) => <Button key={min} variant="outline" loading={silence.isPending} onClick={() => silencing && silence.mutate({ m: silencing, minutes: Number(min) })}>{label}</Button>)}</div></DialogContent></Dialog>
    </Section>
  );
}

function AddMembers({ c, onClose }: { c: Conversation; onClose: () => void }) {
  const qc = useQueryClient();
  const [q, setQ] = useState(''); const search = useDebounced(q, 250); const [picked, setPicked] = useState<Set<string>>(new Set());
  const people = useQuery({ queryKey: ['chat', 'directory', c.event?.id ?? 'college', search], queryFn: () => chatApi.directory({ q: search || undefined, eventId: c.event?.id, limit: 30 }) });
  const add = useMutation({ mutationFn: () => chatApi.addMembers(c.id, [...picked]), onSuccess: (r) => { toast.success(`${r.added} ${r.added === 1 ? 'person' : 'people'} added`); void qc.invalidateQueries({ queryKey: chatKeys.members(c.id) }); void qc.invalidateQueries({ queryKey: chatKeys.conversation(c.id) }); onClose(); }, onError: (e) => toast.error(errorMessage(e)) });
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent><DialogHeader><DialogTitle>{c.type === 'event' ? 'Add participants back' : 'Invite people'}</DialogTitle><DialogDescription>{c.type === 'event' ? 'Registered participants who left or were removed.' : 'People from your college.'}</DialogDescription></DialogHeader>
        <Input autoFocus aria-label="Search people" placeholder="Search by name" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="mt-3 max-h-64 overflow-y-auto rounded-md border">
          {people.isLoading ? <div className="p-4"><Skeleton className="h-8 w-full" /></div> : people.data?.length === 0 ? <EmptyState title="No one found" /> :
            <ul className="divide-y">{people.data!.map((p) => <li key={p.id}><label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-secondary/60"><input type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} aria-label={`Select ${p.name}`} /><Avatar name={p.name} size="sm" /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{p.name}</span><span className="text-xs text-muted-foreground">{titleCase(p.role)}</span></span></label></li>)}</ul>}
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={picked.size === 0} loading={add.isPending} onClick={() => add.mutate()}>Add {picked.size || ''}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Reports({ conversationId }: { conversationId: string }) {
  const qc = useQueryClient();
  const reports = useQuery({ queryKey: ['chat', 'reports', conversationId], queryFn: () => chatApi.reports(conversationId, { status: 'open', limit: 20 }) });
  const resolve = useMutation({ mutationFn: ({ r, status }: { r: Report; status: 'resolved' | 'dismissed' }) => chatApi.resolveReport(r.id, { status }), onSuccess: () => { toast.success('Report closed'); void qc.invalidateQueries({ queryKey: ['chat', 'reports', conversationId] }); }, onError: (e) => toast.error(errorMessage(e)) });
  const n = reports.data?.items.length ?? 0;
  return (
    <Section title={`Reported messages${n ? ` (${n})` : ''}`}>
      {reports.isLoading ? <Skeleton className="h-16 w-full" /> : reports.isError ? <ErrorState error={reports.error} onRetry={() => void reports.refetch()} />
        : n === 0 ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Flag className="h-4 w-4" aria-hidden /> Nothing to review.</p>
        : <ul className="space-y-3">{reports.data!.items.map((r) => (
          <li key={r.id} className="rounded-md border p-3 text-sm"><p className="text-xs text-muted-foreground">{titleCase(r.reason)} · reported by {r.reporter}</p>
            <blockquote className="my-1.5 line-clamp-3 border-l-4 pl-2">{r.snapshot || '(no text)'}</blockquote><p className="text-xs text-muted-foreground">From {r.reportedUser}{r.details ? ` · “${r.details}”` : ''}</p>
            <div className="mt-2 flex gap-2"><Button size="sm" variant="outline" loading={resolve.isPending} onClick={() => resolve.mutate({ r, status: 'dismissed' })}>Dismiss</Button><Button size="sm" loading={resolve.isPending} onClick={() => resolve.mutate({ r, status: 'resolved' })}>Mark resolved</Button></div></li>))}</ul>}
    </Section>
  );
}
