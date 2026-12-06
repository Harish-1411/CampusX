import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_NOTIFICATION_PREFERENCES, type NotificationPreferences } from '@campusx/shared';
import { ApiError } from '@/lib/api';
import { notificationsApi, type NotificationItem } from '@/lib/attendance';
import { chatApi } from '@/lib/chat';
import { fakeSocket } from './fakeSocket';
import { conv, list, mount } from './chatFixtures';

vi.mock('@/lib/socket', async () => { const m = await import('./fakeSocket'); return { acquireSocket: () => m.fakeSocket, releaseSocket: () => undefined }; });
vi.mock('@/lib/sound', async (orig) => ({ ...(await orig<typeof import('@/lib/sound')>()), playNotificationSound: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
const navigateMock = vi.fn();
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => navigateMock }));

import { NotificationBell } from '@/features/notifications/NotificationBell';
import NotificationsPage from '@/features/notifications/NotificationsPage';
import NotificationPreferencesPage from '@/features/notifications/NotificationPreferencesPage';
import { activeConversation } from '@/features/chat/ChatRealtime';
import { playNotificationSound } from '@/lib/sound';
import { toast } from 'sonner';

const note = (over: Partial<NotificationItem> = {}): NotificationItem => ({ id: `n${Math.random()}`, type: 'chat_message', category: 'chat', title: 'Ravi Kumar', message: 'See you at 10', link: '/app/messages/c1', readAt: null, createdAt: new Date().toISOString(), count: 1, meta: { conversationId: 'c1' }, ...over });
const result = (items: NotificationItem[], summary: Record<string, number> = {}) => ({ items, unread: summary.unread ?? items.filter((i) => !i.readAt).length, summary, meta: { page: 1, limit: 20, total: items.length, totalPages: 1 } });
const prefs = (over: Partial<NotificationPreferences> = {}): NotificationPreferences => ({ ...structuredClone(DEFAULT_NOTIFICATION_PREFERENCES), ...over });

beforeEach(() => { fakeSocket.reset(); navigateMock.mockReset(); vi.mocked(playNotificationSound).mockClear(); vi.mocked(toast.info).mockClear(); vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear(); activeConversation.id = null; });

describe('notification centre', () => {
  it('lists history with category labels, grouped counts and unread markers', async () => {
    vi.spyOn(notificationsApi, 'list').mockResolvedValue(result([note({ count: 3, title: 'Ravi Kumar' }), note({ type: 'attendance_checkin', category: 'attendance', title: 'Checked in', message: 'Hack Night', link: null, readAt: new Date().toISOString() })], { unread: 1, unread_chat: 1 }));
    mount(<NotificationsPage />);
    expect(await screen.findByText('Ravi Kumar')).toBeInTheDocument();
    expect(screen.getByText('3 new')).toBeInTheDocument();
    expect(screen.getByText('Checked in')).toBeInTheDocument();
    expect(screen.getAllByLabelText('Unread')).toHaveLength(1);
    expect(screen.getByRole('tab', { name: /Messages/ })).toHaveTextContent('1');
  });

  it('filters by category and by unread through the API', async () => {
    const spy = vi.spyOn(notificationsApi, 'list').mockResolvedValue(result([note()], { unread: 1 }));
    const user = userEvent.setup();
    mount(<NotificationsPage />);
    await screen.findByText('Ravi Kumar');
    await user.click(screen.getByRole('tab', { name: 'Attendance' }));
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ category: 'attendance', page: 1 })));
    await user.click(screen.getByRole('checkbox', { name: 'Unread only' }));
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ unread: 'true' })));
  });

  it('marks all as read, or only the selected category', async () => {
    vi.spyOn(notificationsApi, 'list').mockResolvedValue(result([note()], { unread: 2, unread_chat: 1, unread_team: 1 }));
    const readAll = vi.spyOn(notificationsApi, 'readAll').mockResolvedValue({ data: {} } as never);
    const user = userEvent.setup();
    mount(<NotificationsPage />);
    await user.click(await screen.findByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => expect(readAll).toHaveBeenLastCalledWith(undefined));
    await user.click(screen.getByRole('tab', { name: /Teams/ }));
    await user.click(await screen.findByRole('button', { name: 'Mark teams as read' }));
    await waitFor(() => expect(readAll).toHaveBeenLastCalledWith('team'));
  });

  it('opens an item: marks it read and follows its link', async () => {
    vi.spyOn(notificationsApi, 'list').mockResolvedValue(result([note({ id: 'n1' })]));
    const read = vi.spyOn(notificationsApi, 'read').mockResolvedValue({ data: {} } as never);
    const user = userEvent.setup();
    mount(<NotificationsPage />);
    await user.click(await screen.findByText('See you at 10'));
    expect(read).toHaveBeenCalledWith('n1');
    expect(navigateMock).toHaveBeenCalledWith('/app/messages/c1');
  });

  it('has loading, empty (per filter) and error states, and disables mark-all when nothing is unread', async () => {
    vi.spyOn(notificationsApi, 'list').mockImplementation(() => new Promise(() => undefined));
    const a = mount(<NotificationsPage />);
    expect(screen.getByLabelText('Loading')).toBeInTheDocument();
    a.unmount();
    vi.spyOn(notificationsApi, 'list').mockResolvedValue(result([]));
    const b = mount(<NotificationsPage />);
    expect(await screen.findByText('Nothing here yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark all as read' })).toBeDisabled();
    b.unmount();
    vi.spyOn(notificationsApi, 'list').mockRejectedValue(new ApiError(500, 'X', 'Notifications are unavailable'));
    mount(<NotificationsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Notifications are unavailable');
  });
});

describe('notification bell & live alerts', () => {
  const bell = (p = prefs()) => {
    vi.spyOn(notificationsApi, 'list').mockResolvedValue(result([note()], { unread: 4 }));
    vi.spyOn(notificationsApi, 'preferences').mockResolvedValue(p);
    return mount(<NotificationBell />);
  };

  it('shows the unread badge and a dropdown with the latest items, links to history and settings', async () => {
    const user = userEvent.setup();
    bell();
    expect(await screen.findByTestId('unread-count')).toHaveTextContent('4');
    await user.click(screen.getByRole('button', { name: 'Notifications, 4 unread' }));
    const dlg = screen.getByRole('dialog', { name: 'Notifications' });
    expect(within(dlg).getByText('See you at 10')).toBeInTheDocument();
    expect(within(dlg).getByRole('link', { name: 'View all notifications' })).toHaveAttribute('href', '/app/notifications');
    expect(within(dlg).getByRole('link', { name: 'Notification settings' })).toHaveAttribute('href', '/app/notifications/preferences');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Notifications' })).not.toBeInTheDocument();
  });

  it('on a live push: refreshes, plays the sound and shows a toast', async () => {
    bell();
    await screen.findByTestId('unread-count');
    await waitFor(() => expect(notificationsApi.preferences).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    act(() => fakeSocket.trigger('notification:new', note({ title: 'New announcement', category: 'announcement', type: 'event_announcement', meta: null })));
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith('New announcement', expect.anything()));
    expect(playNotificationSound).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(vi.mocked(notificationsApi.list).mock.calls.length).toBeGreaterThan(1)); // list was refetched
  });

  it('stays silent when sound is switched off in preferences', async () => {
    bell(prefs({ soundEnabled: false }));
    await waitFor(() => expect(notificationsApi.preferences).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    act(() => fakeSocket.trigger('notification:new', note({ category: 'event', type: 'registration_confirmed', meta: null })));
    await waitFor(() => expect(toast.info).toHaveBeenCalled());
    expect(playNotificationSound).not.toHaveBeenCalled();
  });

  it('does not alert for a chat message in the conversation you are looking at', async () => {
    bell();
    await act(async () => { await Promise.resolve(); });
    activeConversation.id = 'c1';
    act(() => fakeSocket.trigger('notification:new', note({ meta: { conversationId: 'c1' } })));
    await act(async () => { await Promise.resolve(); });
    expect(toast.info).not.toHaveBeenCalled();
    expect(playNotificationSound).not.toHaveBeenCalled();
    act(() => fakeSocket.trigger('notification:new', note({ meta: { conversationId: 'other' } })));
    await waitFor(() => expect(toast.info).toHaveBeenCalled());
  });

  it('uses a browser notification (not a toast) when the tab is hidden and the user opted in', async () => {
    const shown: { title: string; opts: NotificationOptions }[] = [];
    class FakeNotification { static permission = 'granted'; onclick: (() => void) | null = null; constructor(public title: string, public opts: NotificationOptions) { shown.push({ title, opts }); } close() { /* noop */ } }
    vi.stubGlobal('Notification', FakeNotification);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      const p = prefs(); p.browser.enabled = true; p.browser.previews = false;
      bell(p);
      await waitFor(() => expect(notificationsApi.preferences).toHaveBeenCalled());
      await act(async () => { await Promise.resolve(); });
      act(() => fakeSocket.trigger('notification:new', note({ title: 'Ravi Kumar', message: 'secret text', meta: { conversationId: 'zzz' } })));
      await waitFor(() => expect(shown).toHaveLength(1));
      expect(shown[0]!.title).toBe('Ravi Kumar');
      expect(shown[0]!.opts.body).toBe('You have a new notification'); // previews off: message text is hidden
      expect(toast.info).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      vi.unstubAllGlobals();
    }
  });
});

describe('notification preferences page', () => {
  const open = async (p = prefs(), muted: ReturnType<typeof conv>[] = []) => {
    vi.spyOn(notificationsApi, 'preferences').mockResolvedValue(p);
    vi.spyOn(chatApi, 'conversations').mockResolvedValue(list(muted));
    // behaves like the API: returns the stored preferences with the patch merged in
    let stored = structuredClone(p);
    const merge = (a: any, b: any): any => (b && typeof b === 'object' && !Array.isArray(b) ? Object.fromEntries([...new Set([...Object.keys(a ?? {}), ...Object.keys(b)])].map((k) => [k, k in b ? merge(a?.[k], b[k]) : a[k]])) : b);
    const save = vi.spyOn(notificationsApi, 'updatePreferences').mockImplementation(async (patch) => (stored = merge(stored, patch)));
    const user = userEvent.setup();
    mount(<NotificationPreferencesPage />);
    await screen.findByRole('heading', { name: 'Notification preferences' });
    return { user, save };
  };

  it('shows the saved values for every category and delivery option', async () => {
    const p = prefs(); p.categories.chat.enabled = false; p.soundEnabled = false; p.emailFrequency = 'daily_digest';
    await open(p);
    expect(screen.getByRole('switch', { name: 'Messages notifications' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: 'Events notifications' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Sound alerts' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByLabelText('E-mail frequency')).toHaveValue('daily_digest');
    for (const name of ['Messages', 'Events', 'Attendance', 'Teams', 'Announcements']) expect(screen.getByRole('switch', { name: `${name} notifications` })).toBeInTheDocument();
  });

  it('saves each change immediately with a minimal patch', async () => {
    const { user, save } = await open();
    await user.click(screen.getByRole('switch', { name: 'Teams notifications' }));
    await waitFor(() => expect(save).toHaveBeenLastCalledWith({ categories: { team: { enabled: false } } }));
    await user.click(screen.getByRole('switch', { name: 'Announcements emails' }));
    await waitFor(() => expect(save).toHaveBeenLastCalledWith({ categories: { announcement: { email: false } } }));
    await user.selectOptions(screen.getByLabelText('E-mail frequency'), 'daily_digest');
    await waitFor(() => expect(save).toHaveBeenLastCalledWith({ emailFrequency: 'daily_digest' }));
    await user.selectOptions(screen.getByLabelText('Message notification style'), 'every_message');
    await waitFor(() => expect(save).toHaveBeenLastCalledWith({ chatDelivery: 'every_message' }));
    await user.click(screen.getByRole('switch', { name: 'Sound alerts' }));
    await waitFor(() => expect(save).toHaveBeenLastCalledWith({ soundEnabled: false }));
    await user.click(screen.getByRole('switch', { name: 'Send read receipts' }));
    await waitFor(() => expect(save).toHaveBeenLastCalledWith({ privacy: { readReceipts: false } }));
    await user.click(screen.getByRole('switch', { name: 'Show when I’m online' }));
    await waitFor(() => expect(save).toHaveBeenLastCalledWith({ privacy: { showOnlineStatus: false } }));
    expect(screen.getByRole('switch', { name: 'Show my last seen time' })).toBeDisabled(); // depends on online status
    expect(toast.success).toHaveBeenCalledWith('Preferences saved');
  });

  it('disables the e-mail switch for a category that is switched off', async () => {
    const p = prefs(); p.categories.team.enabled = false;
    await open(p);
    expect(screen.getByRole('switch', { name: 'Teams emails' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Events emails' })).toBeEnabled();
  });

  it('reports a failed save and restores the server value', async () => {
    const { user, save } = await open();
    save.mockRejectedValueOnce(new ApiError(500, 'X', 'Could not save'));
    await user.click(screen.getByRole('switch', { name: 'Teams notifications' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not save'));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Teams notifications' })).toHaveAttribute('aria-checked', 'true'));
  });

  it('turns on browser notifications only after the browser grants permission', async () => {
    const requestPermission = vi.fn().mockResolvedValue('granted');
    class FakeNotification { static permission = 'default'; static requestPermission = requestPermission; constructor() { /* shown on enable */ } }
    vi.stubGlobal('Notification', FakeNotification);
    try {
      const { user, save } = await open();
      await user.click(screen.getByRole('switch', { name: 'Browser notifications' }));
      await waitFor(() => expect(requestPermission).toHaveBeenCalled());
      await waitFor(() => expect(save).toHaveBeenLastCalledWith({ browser: { enabled: true } }));
    } finally { vi.unstubAllGlobals(); }
  });

  it('does not enable browser notifications when permission is denied, and explains why', async () => {
    class FakeNotification { static permission = 'denied'; }
    vi.stubGlobal('Notification', FakeNotification);
    try {
      const { save } = await open();
      const sw = screen.getByRole('switch', { name: 'Browser notifications' });
      expect(sw).toBeDisabled();
      expect(screen.getByText('Blocked in your browser settings.')).toBeInTheDocument();
      expect(save).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it('plays a test sound', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Play test sound' }));
    expect(playNotificationSound).toHaveBeenCalled();
  });

  it('lists muted conversations and unmutes one', async () => {
    const muted = conv({ id: 'c9', name: 'Noisy Group', type: 'channel', direct: null, mutedUntil: '2999-01-01T00:00:00Z' });
    const unmute = vi.spyOn(chatApi, 'updateMine').mockResolvedValue(muted);
    const { user } = await open(prefs(), [muted]);
    expect(await screen.findByText('Noisy Group')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Unmute' }));
    expect(unmute).toHaveBeenCalledWith('c9', { mute: 'off' });
  });

  it('shows an error state with retry when preferences cannot be loaded', async () => {
    vi.spyOn(notificationsApi, 'preferences').mockRejectedValueOnce(new ApiError(500, 'X', 'Preferences unavailable')).mockResolvedValue(prefs());
    vi.spyOn(chatApi, 'conversations').mockResolvedValue(list([]));
    const user = userEvent.setup();
    mount(<NotificationPreferencesPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Preferences unavailable');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Notification preferences' })).toBeInTheDocument();
  });
});
