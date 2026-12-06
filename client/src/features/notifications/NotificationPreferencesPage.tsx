import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellOff, Volume2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { CATEGORY_LABELS, PREFERENCE_CATEGORIES, type NotificationPreferences } from '@campusx/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, PageHeader } from '@/components/common';
import { errorMessage } from '@/lib/api';
import { notificationsApi, type PreferencesPatch } from '@/lib/attendance';
import { chatApi } from '@/lib/chat';
import { browserNotificationsSupported, playNotificationSound } from '@/lib/sound';
import { cn } from '@/lib/utils';
import { chatKeys } from '@/features/chat/ChatRealtime';
import { PREFS_KEY } from './useNotificationEffects';

const HINTS: Record<(typeof PREFERENCE_CATEGORIES)[number], string> = {
  chat: 'New direct, event and channel messages.', event: 'Registrations, waitlist changes, approvals and event updates.', attendance: 'Check-in and check-out confirmations.',
  team: 'Team invitations and changes to your teams.', announcement: 'Event announcements and college-wide notices.',
};

export function Switch({ checked, onChange, label, disabled, description }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; description?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50', checked ? 'bg-primary' : 'bg-slate-300')} title={description}>
      <span className={cn('absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform', checked && 'translate-x-5')} />
    </button>
  );
}

const Row = ({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) => (
  <div className="flex items-center justify-between gap-4 py-3"><div className="min-w-0"><p className="text-sm font-medium">{title}</p>{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div><div className="shrink-0">{children}</div></div>
);

/** Every control saves immediately (optimistically) and is persisted in MongoDB via PATCH /notifications/preferences. */
export default function NotificationPreferencesPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: PREFS_KEY, queryFn: notificationsApi.preferences });
  const save = useMutation({
    mutationFn: (patch: PreferencesPatch) => notificationsApi.updatePreferences(patch),
    onSuccess: (data) => { qc.setQueryData(PREFS_KEY, data); toast.success('Preferences saved'); },
    onError: (e) => { toast.error(errorMessage(e)); void qc.invalidateQueries({ queryKey: PREFS_KEY }); },
  });
  const muted = useQuery({ queryKey: [...chatKeys.conversations, 'muted'], queryFn: () => chatApi.conversations({ muted: 'true', limit: 100 }) });
  const unmute = useMutation({ mutationFn: (id: string) => chatApi.updateMine(id, { mute: 'off' }), onSuccess: () => { toast.success('Notifications back on'); void qc.invalidateQueries({ queryKey: chatKeys.conversations }); }, onError: (e) => toast.error(errorMessage(e)) });
  const [perm, setPerm] = useState<NotificationPermission | 'unsupported'>(() => (browserNotificationsSupported() ? Notification.permission : 'unsupported'));

  if (q.isLoading) return <div className="space-y-4" aria-busy="true" aria-label="Loading preferences"><Skeleton className="h-10 w-64" /><Skeleton className="h-56 w-full" /><Skeleton className="h-40 w-full" /></div>;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const p: NotificationPreferences = q.data;
  const set = (patch: PreferencesPatch) => { qc.setQueryData<NotificationPreferences>(PREFS_KEY, (d) => d && ({ ...d, ...(patch as object), categories: { ...d.categories, ...Object.fromEntries(Object.entries(patch.categories ?? {}).map(([k, v]) => [k, { ...d.categories[k as keyof typeof d.categories], ...v }])) }, browser: { ...d.browser, ...patch.browser }, privacy: { ...d.privacy, ...patch.privacy } }) as NotificationPreferences); save.mutate(patch); };

  const toggleBrowser = async (on: boolean) => {
    if (!on) return set({ browser: { enabled: false } });
    if (perm === 'unsupported') return toast.error('This browser does not support desktop notifications.');
    let result = perm;
    if (perm === 'default') { result = await Notification.requestPermission(); setPerm(result); }
    if (result !== 'granted') return toast.error('Notifications are blocked. Allow them for this site in your browser settings, then try again.');
    set({ browser: { enabled: true } });
    try { new Notification('Notifications enabled', { body: 'You will be alerted here when CampusX is in the background.' }); } catch { /* ignore */ }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader title="Notification preferences" description="Choose what you hear about and how. Changes apply immediately." actions={<Button variant="outline" asChild><Link to="/app/notifications">View notifications</Link></Button>} />

      <Card><CardHeader><CardTitle>What to notify me about</CardTitle><CardDescription>Important account and safety notices (such as a cancelled event or a removed registration) are always delivered.</CardDescription></CardHeader>
        <CardContent>
          <div className="grid grid-cols-[1fr_auto_auto] items-center gap-x-6 text-xs font-medium text-muted-foreground"><span /><span className="w-12 text-center">Notify</span><span className="w-12 text-center">Email</span></div>
          <div className="divide-y">
            {PREFERENCE_CATEGORIES.map((c) => (
              <div key={c} className="grid grid-cols-[1fr_auto_auto] items-center gap-x-6 py-3">
                <div><p className="text-sm font-medium">{CATEGORY_LABELS[c]}</p><p className="text-xs text-muted-foreground">{HINTS[c]}</p></div>
                <div className="flex w-12 justify-center"><Switch checked={p.categories[c].enabled} label={`${CATEGORY_LABELS[c]} notifications`} onChange={(v) => set({ categories: { [c]: { enabled: v } } })} /></div>
                <div className="flex w-12 justify-center"><Switch checked={p.categories[c].enabled && p.categories[c].email} disabled={!p.categories[c].enabled} label={`${CATEGORY_LABELS[c]} emails`} onChange={(v) => set({ categories: { [c]: { email: v } } })} /></div>
              </div>))}
          </div>
        </CardContent></Card>

      <Card><CardHeader><CardTitle>Delivery</CardTitle></CardHeader><CardContent className="divide-y">
        <Row title="E-mail frequency" hint="Applies to categories where e-mail is switched on."><Select aria-label="E-mail frequency" value={p.emailFrequency} onChange={(e) => set({ emailFrequency: e.target.value as NotificationPreferences['emailFrequency'] })} className="w-48"><option value="instant">Send right away</option><option value="daily_digest">One daily summary</option></Select></Row>
        <Row title="Message notifications" hint="Several unread messages in one chat can be grouped into a single notification."><Select aria-label="Message notification style" value={p.chatDelivery} onChange={(e) => set({ chatDelivery: e.target.value as NotificationPreferences['chatDelivery'] })} className="w-48"><option value="summary">Group per conversation</option><option value="every_message">Every message</option></Select></Row>
        <Row title="Browser notifications" hint={perm === 'unsupported' ? 'Not supported by this browser.' : perm === 'denied' ? 'Blocked in your browser settings.' : 'Shown by your operating system when CampusX is in a background tab.'}><Switch checked={p.browser.enabled && perm === 'granted'} disabled={perm === 'unsupported' || perm === 'denied'} label="Browser notifications" onChange={(v) => void toggleBrowser(v)} /></Row>
        {p.browser.enabled && <Row title="Show message previews" hint="Turn off to hide message text in desktop notifications."><Switch checked={p.browser.previews} label="Show previews in browser notifications" onChange={(v) => set({ browser: { previews: v } })} /></Row>}
        <Row title="Sound alerts" hint="A short chime for new notifications."><span className="flex items-center gap-3"><Button variant="ghost" size="sm" onClick={playNotificationSound} aria-label="Play test sound"><Volume2 className="h-4 w-4" aria-hidden /> Test</Button><Switch checked={p.soundEnabled} label="Sound alerts" onChange={(v) => set({ soundEnabled: v })} /></span></Row>
      </CardContent></Card>

      <Card><CardHeader><CardTitle>Privacy</CardTitle><CardDescription>Only people you share a conversation with can ever see this.</CardDescription></CardHeader><CardContent className="divide-y">
        <Row title="Show when I’m online"><Switch checked={p.privacy.showOnlineStatus} label="Show when I’m online" onChange={(v) => set({ privacy: { showOnlineStatus: v } })} /></Row>
        <Row title="Show my last seen time" hint="Needs “Show when I’m online”."><Switch checked={p.privacy.showOnlineStatus && p.privacy.showLastSeen} disabled={!p.privacy.showOnlineStatus} label="Show my last seen time" onChange={(v) => set({ privacy: { showLastSeen: v } })} /></Row>
        <Row title="Send read receipts" hint="If off, people will not see when you have read their messages (and you will not see theirs)."><Switch checked={p.privacy.readReceipts} label="Send read receipts" onChange={(v) => set({ privacy: { readReceipts: v } })} /></Row>
      </CardContent></Card>

      <Card><CardHeader><CardTitle>Muted conversations</CardTitle><CardDescription>These stay in your inbox but never alert you.</CardDescription></CardHeader><CardContent>
        {muted.isLoading ? <Skeleton className="h-12 w-full" /> : muted.isError ? <ErrorState error={muted.error} onRetry={() => void muted.refetch()} />
          : muted.data!.items.length === 0 ? <EmptyState title="No muted conversations" description="Mute a conversation from its details panel." />
          : <ul className="divide-y">{muted.data!.items.map((c) => <li key={c.id} className="flex items-center justify-between gap-3 py-2.5"><span className="flex min-w-0 items-center gap-2"><BellOff className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /><span className="truncate text-sm font-medium">{c.name}</span></span><Button size="sm" variant="outline" loading={unmute.isPending && unmute.variables === c.id} onClick={() => unmute.mutate(c.id)}>Unmute</Button></li>)}</ul>}
      </CardContent></Card>
    </div>
  );
}
