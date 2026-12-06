import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Hash, Loader2, Megaphone, Users } from 'lucide-react';
import { toast } from 'sonner';
import { CHANNEL_KINDS, type ChannelKind } from '@campusx/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EmptyState, ErrorState } from '@/components/common';
import { errorMessage } from '@/lib/api';
import { chatApi, type Conversation } from '@/lib/chat';
import { useDebounced } from '@/hooks/useDebounced';
import { useAuth } from '@/features/auth/AuthContext';
import { cn, titleCase } from '@/lib/utils';
import { departmentsApi } from '@/services';
import { chatKeys } from './ChatRealtime';
import { Avatar } from './chat-ui';

type Tab = 'people' | 'events' | 'channels';
const KIND_HELP: Record<ChannelKind, string> = { announcement: 'Everyone in the college reads it; only admins post.', general: 'Open discussion for the whole college.', department: 'For one department.', organizers: 'For organizers and admins.', custom: 'Invite-only group of your choosing.' };

export function NewConversationDialog({ open, onOpenChange, onOpened, initialTab = 'people' }: { open: boolean; onOpenChange: (o: boolean) => void; onOpened: (c: Conversation) => void; initialTab?: Tab }) {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>(initialTab);
  const tabs: { id: Tab; label: string; icon: typeof Users }[] = [{ id: 'people', label: 'People', icon: Users }, { id: 'events', label: 'Event chats', icon: CalendarDays }, { id: 'channels', label: 'Channels', icon: Hash }];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>New conversation</DialogTitle><DialogDescription>Message someone, join an event chat, or browse your college channels.</DialogDescription></DialogHeader>
        <div role="tablist" aria-label="Conversation type" className="mb-4 flex gap-1 rounded-lg bg-secondary p-1">
          {tabs.map((t) => <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={cn('flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium', tab === t.id ? 'bg-card shadow-sm' : 'text-muted-foreground hover:text-foreground')}><t.icon className="h-4 w-4" aria-hidden /> {t.label}</button>)}
        </div>
        {tab === 'people' && <PeopleTab onOpened={onOpened} />}
        {tab === 'events' && <EventsTab onOpened={onOpened} />}
        {tab === 'channels' && <ChannelsTab onOpened={onOpened} canCreate={user?.role === 'college_admin'} />}
      </DialogContent>
    </Dialog>
  );
}

function PeopleTab({ onOpened }: { onOpened: (c: Conversation) => void }) {
  const [q, setQ] = useState(''); const search = useDebounced(q, 250);
  const people = useQuery({ queryKey: ['chat', 'directory', search], queryFn: () => chatApi.directory({ q: search || undefined, limit: 30 }) });
  const open = useMutation({ mutationFn: (id: string) => chatApi.openDirect(id), onSuccess: onOpened, onError: (e) => toast.error(errorMessage(e)) });
  return (
    <div>
      <Label htmlFor="people-search" className="sr-only">Search people</Label>
      <Input id="people-search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people in your college" />
      <p className="mt-2 text-xs text-muted-foreground">Looking for an event organizer or another participant? Open the event’s chat from the “Event chats” tab, or use “Message organizers” on an event you registered for.</p>
      <div className="mt-3 max-h-72 overflow-y-auto rounded-md border" aria-busy={people.isLoading}>
        {people.isLoading ? <div className="flex justify-center p-6"><Loader2 className="h-5 w-5 animate-spin" aria-label="Loading people" /></div>
          : people.isError ? <ErrorState error={people.error} onRetry={() => void people.refetch()} />
          : people.data!.length === 0 ? <EmptyState title="No one found" description={search ? 'Try a different name.' : 'There is nobody else in your college yet.'} />
          : <ul className="divide-y">{people.data!.map((p) => (
            <li key={p.id}><button onClick={() => open.mutate(p.id)} disabled={open.isPending} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-secondary/60 disabled:opacity-60">
              <Avatar name={p.name} size="sm" /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{p.name}</span><span className="text-xs text-muted-foreground">{titleCase(p.role)}</span></span>
              {open.isPending && open.variables === p.id && <Loader2 className="h-4 w-4 animate-spin" aria-label="Opening" />}</button></li>))}</ul>}
      </div>
    </div>
  );
}

function EventsTab({ onOpened }: { onOpened: (c: Conversation) => void }) {
  const events = useQuery({ queryKey: ['chat', 'event-options'], queryFn: chatApi.availableEvents });
  const qc = useQueryClient();
  const join = useMutation({ mutationFn: (id: string) => chatApi.joinEvent(id), onSuccess: (c) => { void qc.invalidateQueries({ queryKey: chatKeys.conversations }); onOpened(c); }, onError: (e) => toast.error(errorMessage(e)) });
  if (events.isLoading) return <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin" aria-label="Loading events" /></div>;
  if (events.isError) return <ErrorState error={events.error} onRetry={() => void events.refetch()} />;
  if (events.data!.length === 0) return <EmptyState title="No event chats yet" description="When you register for an event that has opened, its group chat appears here. Organizers see the events they manage." />;
  return (
    <ul className="max-h-80 divide-y overflow-y-auto rounded-md border">
      {events.data!.map((e) => (
        <li key={e.eventId} className="flex items-center gap-3 px-3 py-2.5">
          <Avatar name={e.title} size="sm" icon={<CalendarDays className="h-3.5 w-3.5" aria-hidden />} />
          <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{e.title}</span><span className="text-xs capitalize text-muted-foreground">{e.status.replace(/_/g, ' ')}</span></span>
          <Button size="sm" variant={e.joined ? 'outline' : 'default'} loading={join.isPending && join.variables === e.eventId} onClick={() => join.mutate(e.eventId)}>{e.joined ? 'Open' : 'Join chat'}</Button>
        </li>
      ))}
    </ul>
  );
}

function ChannelsTab({ onOpened, canCreate }: { onOpened: (c: Conversation) => void; canCreate: boolean }) {
  const [creating, setCreating] = useState(false);
  const qc = useQueryClient();
  const channels = useQuery({ queryKey: ['chat', 'channel-options'], queryFn: chatApi.discover });
  const join = useMutation({ mutationFn: (id: string) => chatApi.rejoin(id), onSuccess: (c) => { void qc.invalidateQueries({ queryKey: chatKeys.conversations }); onOpened(c); }, onError: (e) => toast.error(errorMessage(e)) });
  if (creating) return <CreateChannel onCancel={() => setCreating(false)} onCreated={(c) => { void qc.invalidateQueries({ queryKey: chatKeys.conversations }); onOpened(c); }} />;
  return (
    <div>
      {canCreate && <div className="mb-3 flex justify-end"><Button size="sm" onClick={() => setCreating(true)}><Megaphone className="h-4 w-4" aria-hidden /> Create channel</Button></div>}
      {channels.isLoading ? <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin" aria-label="Loading channels" /></div>
        : channels.isError ? <ErrorState error={channels.error} onRetry={() => void channels.refetch()} />
        : channels.data!.length === 0 ? <EmptyState title="You are in every channel" description={canCreate ? 'Create a channel for announcements, a department, or a group.' : 'Channels you belong to are listed in your inbox. Admins create new ones.'} />
        : <ul className="max-h-72 divide-y overflow-y-auto rounded-md border">{channels.data!.map((c) => (
          <li key={c.id} className="flex items-center gap-3 px-3 py-2.5"><Avatar name={c.name} size="sm" icon={<Hash className="h-3.5 w-3.5" aria-hidden />} />
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{c.name}</span><span className="block truncate text-xs text-muted-foreground">{c.description ?? titleCase(c.channelKind)}</span></span>
            <Button size="sm" loading={join.isPending && join.variables === c.id} onClick={() => join.mutate(c.id)}>Join</Button></li>))}</ul>}
    </div>
  );
}

function CreateChannel({ onCancel, onCreated }: { onCancel: () => void; onCreated: (c: Conversation) => void }) {
  const [name, setName] = useState(''); const [description, setDescription] = useState(''); const [kind, setKind] = useState<ChannelKind>('announcement'); const [departmentId, setDepartmentId] = useState('');
  const depts = useQuery({ queryKey: ['departments', 'options'], queryFn: async () => (await departmentsApi.list({ limit: 100 })).data, enabled: kind === 'department' });
  const m = useMutation({ mutationFn: () => chatApi.createChannel({ name: name.trim(), description: description.trim() || undefined, channelKind: kind, departmentId: kind === 'department' ? departmentId : undefined }), onSuccess: (c) => { toast.success('Channel created'); onCreated(c); }, onError: (e) => toast.error(errorMessage(e)) });
  const valid = name.trim().length >= 2 && (kind !== 'department' || !!departmentId);
  return (
    <div className="space-y-3">
      <div><Label htmlFor="ch-name">Channel name</Label><Input id="ch-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="e.g. College announcements" /></div>
      <div><Label htmlFor="ch-kind">Type</Label><Select id="ch-kind" value={kind} onChange={(e) => setKind(e.target.value as ChannelKind)}>{CHANNEL_KINDS.map((k) => <option key={k} value={k}>{titleCase(k)}</option>)}</Select><p className="mt-1 text-xs text-muted-foreground">{KIND_HELP[kind]}</p></div>
      {kind === 'department' && <div><Label htmlFor="ch-dept">Department</Label><Select id="ch-dept" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}><option value="">Choose a department…</option>{depts.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></div>}
      <div><Label htmlFor="ch-desc">Description (optional)</Label><Textarea id="ch-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} /></div>
      <div className="flex justify-end gap-2"><Button variant="outline" onClick={onCancel}>Back</Button><Button disabled={!valid} loading={m.isPending} onClick={() => m.mutate()}>Create channel</Button></div>
    </div>
  );
}
