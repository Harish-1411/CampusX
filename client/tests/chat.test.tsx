import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { chatApi } from '@/lib/chat';
import { chatStore } from '@/lib/chat-store';
import { fakeSocket } from './fakeSocket';
import { conv, list, mine, mount, msg, page, resetFixtures } from './chatFixtures';

vi.mock('@/lib/socket', async () => { const m = await import('./fakeSocket'); return { acquireSocket: () => m.fakeSocket, releaseSocket: () => undefined }; });
vi.mock('@/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me', name: 'Asha Rao', role: 'student' } }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { ChatRealtime } from '@/features/chat/ChatRealtime';
import ChatPage from '@/features/chat/ChatPage';
import { Composer } from '@/features/chat/Composer';
import { ConversationList } from '@/features/chat/ConversationList';
import { toast } from 'sonner';

const ravi = conv({ id: 'c1', name: 'Ravi Kumar', unread: 2, lastMessage: { preview: 'See you at 10', senderName: 'Ravi Kumar', kind: 'text', at: new Date().toISOString(), seq: 3 } });
const group = conv({ id: 'c2', type: 'channel', name: 'College News', direct: null, channelKind: 'announcement', postingPolicy: 'admins_only', level: 'react', memberCount: 120, mutedUntil: '2999-01-01T00:00:00Z', lastMessage: { preview: 'Exams start Monday', senderName: 'Dean Office', kind: 'announcement', at: new Date().toISOString(), seq: 9 }, unread: 0 });
const eventChat = conv({ id: 'c3', type: 'event', name: 'Hack Night', direct: null, memberCount: 40, event: { id: 'ev1', title: 'Hack Night', slug: 'hack-night', status: 'registration_open', startAt: '2026-12-01T09:00:00Z', endAt: '2026-12-01T17:00:00Z', mode: 'offline', venue: 'Main Auditorium' } });

const setup = (items = [ravi, group, eventChat]) => {
  vi.spyOn(chatApi, 'conversations').mockResolvedValue(list(items, 2));
  vi.spyOn(chatApi, 'unread').mockResolvedValue({ unread: 2, unreadConversations: 1 });
  vi.spyOn(chatApi, 'presence').mockResolvedValue({});
  vi.spyOn(chatApi, 'markRead').mockResolvedValue({ lastReadSeq: 3, unread: 0 });
  vi.spyOn(chatApi, 'conversation').mockImplementation(async (id) => items.find((c) => c.id === id) ?? ravi);
};

beforeEach(() => {
  resetFixtures(); fakeSocket.reset(); chatStore.reset(); vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear();
  URL.createObjectURL = vi.fn(() => 'blob:preview'); URL.revokeObjectURL = vi.fn();
});

describe('conversation inbox', () => {
  it('renders every conversation type with preview, unread badge and a muted marker', async () => {
    setup();
    mount(<ConversationList onSelect={() => undefined} onNew={() => undefined} />);
    expect(await screen.findByRole('button', { name: 'Ravi Kumar, 2 unread' })).toBeInTheDocument();
    const news = screen.getByRole('button', { name: /College News/ });
    expect(within(news).getByLabelText('Muted')).toBeInTheDocument();
    expect(within(news).getByText(/Exams start Monday/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Hack Night/ })).toBeInTheDocument();
    expect(screen.getByLabelText('2 unread')).toBeInTheDocument(); // header total
    expect(screen.getByRole('tab', { name: 'Events' })).toBeInTheDocument();
  });

  it('filters by tab and by search text through the API', async () => {
    setup();
    const user = userEvent.setup();
    mount(<ConversationList onSelect={() => undefined} onNew={() => undefined} />);
    await screen.findByText('Ravi Kumar');
    await user.click(screen.getByRole('tab', { name: 'Channels' }));
    await waitFor(() => expect(chatApi.conversations).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'channel' })));
    await user.click(screen.getByRole('tab', { name: 'Archived' }));
    await waitFor(() => expect(chatApi.conversations).toHaveBeenLastCalledWith(expect.objectContaining({ archived: 'true' })));
    await user.type(screen.getByLabelText('Search conversations'), 'rav');
    await waitFor(() => expect(chatApi.conversations).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'rav' })));
  });

  it('shows skeletons while loading, an empty state with a call to action, and a retryable error', async () => {
    vi.spyOn(chatApi, 'conversations').mockImplementation(() => new Promise(() => undefined));
    const first = mount(<ConversationList onSelect={() => undefined} onNew={() => undefined} />);
    expect(screen.getByLabelText('Loading conversations')).toBeInTheDocument();
    first.unmount();

    vi.spyOn(chatApi, 'conversations').mockResolvedValue(list([]));
    const onNew = vi.fn(); const user = userEvent.setup();
    const second = mount(<ConversationList onSelect={() => undefined} onNew={onNew} />);
    expect(await screen.findByText('No conversations yet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start a conversation' }));
    expect(onNew).toHaveBeenCalled();
    second.unmount();

    const failing = vi.spyOn(chatApi, 'conversations').mockRejectedValueOnce(new ApiError(500, 'X', 'Server exploded')).mockResolvedValue(list([ravi]));
    mount(<ConversationList onSelect={() => undefined} onNew={() => undefined} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Server exploded');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Ravi Kumar')).toBeInTheDocument();
    expect(failing).toHaveBeenCalledTimes(2);
  });
});

describe('conversation navigation', () => {
  it('opens a conversation from the inbox and updates the URL', async () => {
    setup();
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([msg({ body: 'hello there' })]));
    const user = userEvent.setup();
    mount(<ChatPage />);
    expect(await screen.findByText('Your messages')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Ravi Kumar, 2 unread' }));
    expect(await screen.findByText('hello there')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/app/messages/c1');
    expect(screen.getByRole('heading', { name: 'Ravi Kumar', level: 2 })).toBeInTheDocument();
  });

  it('shows the event banner for event chats and the announcements-only notice for channels', async () => {
    setup();
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([msg({ conversationId: 'c3' })]));
    const first = mount(<ChatPage />, '/app/messages/c3');
    const banner = await screen.findByTestId('event-banner');
    expect(within(banner).getByRole('link', { name: 'Hack Night' })).toHaveAttribute('href', '/events/hack-night');
    expect(within(banner).getByText('Main Auditorium')).toBeInTheDocument();
    first.unmount();
    mount(<ChatPage />, '/app/messages/c2');
    expect(await screen.findByText(/Only organizers and admins can post here/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Message')).not.toBeInTheDocument();
  });

  it('joins an event chat from a deep link (?event=) and redirects to it', async () => {
    setup();
    vi.spyOn(chatApi, 'joinEvent').mockResolvedValue(eventChat);
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([]));
    mount(<ChatPage />, '/app/messages?event=ev1');
    await waitFor(() => expect(chatApi.joinEvent).toHaveBeenCalledWith('ev1'));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/app/messages/c3'));
  });

  it('shows the not-found / no-access state for a conversation the server refuses', async () => {
    setup();
    vi.spyOn(chatApi, 'conversation').mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Not found'));
    mount(<ChatPage />, '/app/messages/zzz');
    expect(await screen.findByRole('alert')).toHaveTextContent('Not found');
  });
});

describe('message history', () => {
  it('renders messages with day separators, own vs others, edited and deleted states', async () => {
    setup();
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([
      msg({ body: 'from Ravi' }), mine({ body: 'from me', editedAt: new Date().toISOString() }), msg({ body: 'gone', deleted: true }),
    ]));
    mount(<ChatPage />, '/app/messages/c1');
    expect(await screen.findByText('from Ravi')).toBeInTheDocument();
    expect(screen.getByText('from me')).toBeInTheDocument();
    expect(screen.getByText('edited')).toBeInTheDocument();
    expect(screen.getByText('This message was deleted')).toBeInTheDocument();
    expect(screen.getAllByRole('separator', { name: 'Today' })).toHaveLength(1);
    expect(screen.getByRole('log', { name: 'Messages' })).toBeInTheDocument();
  });

  it('loads earlier messages page by page using the cursor', async () => {
    setup();
    const newer = [msg({ seq: 31, body: 'newest' })]; const older = [msg({ seq: 1, body: 'oldest' })];
    const spy = vi.spyOn(chatApi, 'messages').mockImplementation(async (_id, q) => (q?.before ? page(older) : page(newer, { hasMore: true, nextBefore: 31 })));
    const user = userEvent.setup();
    mount(<ChatPage />, '/app/messages/c1');
    expect(await screen.findByText('newest')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Load earlier messages' }));
    expect(await screen.findByText('oldest')).toBeInTheDocument();
    expect(spy).toHaveBeenLastCalledWith('c1', expect.objectContaining({ before: 31 }));
    expect(screen.getByText('Beginning of the conversation')).toBeInTheDocument();
  });

  it('shows an empty-conversation prompt, a loading skeleton and a retryable error', async () => {
    setup();
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([]));
    const a = mount(<ChatPage />, '/app/messages/c1');
    expect(await screen.findByText('Say hello to Ravi Kumar')).toBeInTheDocument();
    a.unmount();
    vi.spyOn(chatApi, 'messages').mockImplementation(() => new Promise(() => undefined));
    const b = mount(<ChatPage />, '/app/messages/c1');
    expect(await screen.findByLabelText('Loading messages')).toBeInTheDocument();
    b.unmount();
    vi.spyOn(chatApi, 'messages').mockRejectedValue(new ApiError(500, 'X', 'History unavailable'));
    mount(<ChatPage />, '/app/messages/c1');
    expect(await screen.findByText('History unavailable')).toBeInTheDocument();
  });

  it('marks the conversation read once its messages are on screen', async () => {
    setup();
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([msg({ seq: 3 })]));
    mount(<ChatPage />, '/app/messages/c1');
    await waitFor(() => expect(chatApi.markRead).toHaveBeenCalledWith('c1', 3));
  });
});

describe('sending messages', () => {
  it('sends on Enter with an idempotency key, shows it immediately, clears the box, and keeps Shift+Enter for new lines', async () => {
    setup();
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([msg({ body: 'earlier' })]));
    let release: (m: unknown) => void = () => undefined;
    const send = vi.spyOn(chatApi, 'send').mockImplementation((_id, b) => new Promise((res) => { release = () => res(mine({ id: 'srv1', body: b.body ?? '', clientMessageId: b.clientMessageId, seq: 9 })); }));
    const user = userEvent.setup();
    mount(<ChatPage />, '/app/messages/c1');
    const box = await screen.findByLabelText('Message');
    await user.type(box, 'line one{Shift>}{Enter}{/Shift}line two');
    expect(box).toHaveValue('line one\nline two');
    await user.keyboard('{Enter}');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![1]).toMatchObject({ body: 'line one\nline two', kind: 'text', clientMessageId: expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/) });
    expect(await screen.findByText(/line one/)).toBeInTheDocument();           // optimistic copy
    expect(screen.getByLabelText('Sending')).toBeInTheDocument();
    expect(box).toHaveValue('');
    await act(async () => { release(null); });
    await waitFor(() => expect(screen.queryByLabelText('Sending')).not.toBeInTheDocument());
    expect(screen.getAllByText(/line one/)).toHaveLength(1);                   // replaced, not duplicated
  });

  it('does not send blank messages; Send is disabled until there is text', async () => {
    setup();
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([msg()]));
    const send = vi.spyOn(chatApi, 'send');
    const user = userEvent.setup();
    mount(<ChatPage />, '/app/messages/c1');
    const btn = await screen.findByRole('button', { name: 'Send message' });
    expect(btn).toBeDisabled();
    await user.type(screen.getByLabelText('Message'), '   ');
    expect(btn).toBeDisabled();
    await user.keyboard('{Enter}');
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps a failed message with a retry that reuses the same idempotency key', async () => {
    setup();
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([msg()]));
    const send = vi.spyOn(chatApi, 'send').mockRejectedValueOnce(new ApiError(500, 'X', 'Network down')).mockImplementation(async (_i, b) => mine({ id: 'ok', body: b.body ?? '', clientMessageId: b.clientMessageId, seq: 9 }));
    const user = userEvent.setup();
    mount(<ChatPage />, '/app/messages/c1');
    await user.type(await screen.findByLabelText('Message'), 'important{Enter}');
    await user.click(await screen.findByRole('button', { name: /Not sent/ }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1]![1].clientMessageId).toBe(send.mock.calls[0]![1].clientMessageId);
    expect(toast.error).toHaveBeenCalledWith('Network down');
    await waitFor(() => expect(screen.queryByRole('button', { name: /Not sent/ })).not.toBeInTheDocument());
  });

  it('lets a moderator send an announcement, and hides that option from ordinary members', async () => {
    const adminConv = conv({ id: 'c3', type: 'event', name: 'Hack Night', direct: null, isModerator: true, event: eventChat.event });
    setup([adminConv]);
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([msg({ conversationId: 'c3' })]));
    const send = vi.spyOn(chatApi, 'send').mockImplementation(async (_i, b) => mine({ id: 'a1', kind: 'announcement', body: b.body ?? '', clientMessageId: b.clientMessageId }));
    const user = userEvent.setup();
    mount(<ChatPage />, '/app/messages/c3');
    await user.click(await screen.findByLabelText(/Send as announcement/));
    await user.type(screen.getByLabelText('Message'), 'Doors open at 9{Enter}');
    expect(send.mock.calls[0]![1]).toMatchObject({ kind: 'announcement', body: 'Doors open at 9' });
    expect((await screen.findAllByText('Announcement')).length).toBeGreaterThan(0);
  });

  it('members never see the announcement toggle', async () => {
    setup([eventChat]);
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([msg({ conversationId: 'c3' })]));
    mount(<ChatPage />, '/app/messages/c3');
    await screen.findByLabelText('Message');
    expect(screen.queryByLabelText(/Send as announcement/)).not.toBeInTheDocument();
  });
});

describe('real-time updates', () => {
  const live = async () => {
    setup();
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([msg({ body: 'history', seq: 3 })]));
    const r = mount(<><ChatRealtime /><ChatPage /></>, '/app/messages/c1');
    await screen.findByText('history');
    return r;
  };

  it('appends a pushed message once, even if the same message arrives twice, and acknowledges delivery', async () => {
    await live();
    const incoming = msg({ id: 'push1', seq: 4, body: 'pushed live' });
    act(() => { fakeSocket.trigger('message:new', incoming); fakeSocket.trigger('message:new', incoming); });
    expect(await screen.findByText('pushed live')).toBeInTheDocument();
    expect(within(screen.getByRole('log', { name: 'Messages' })).getAllByText('pushed live')).toHaveLength(1);
    expect(fakeSocket.emit).toHaveBeenCalledWith('message:delivered', { conversationId: 'c1', seq: 4 }, expect.any(Function));
  });

  it('shows who is typing and clears it when they stop', async () => {
    await live();
    act(() => fakeSocket.trigger('typing', { conversationId: 'c1', userId: 'u2', name: 'Ravi Kumar', isTyping: true }));
    expect(await screen.findByTestId('typing-indicator')).toHaveTextContent('Ravi Kumar is typing');
    act(() => fakeSocket.trigger('typing', { conversationId: 'c1', userId: 'u3', name: 'Meera', isTyping: true }));
    expect(screen.getByTestId('typing-indicator')).toHaveTextContent('Ravi Kumar and Meera are typing');
    act(() => { fakeSocket.trigger('typing', { conversationId: 'c1', userId: 'u2', name: 'Ravi Kumar', isTyping: false }); fakeSocket.trigger('typing', { conversationId: 'c1', userId: 'u3', name: 'Meera', isTyping: false }); });
    await waitFor(() => expect(screen.queryByTestId('typing-indicator')).not.toBeInTheDocument());
  });

  it('ignores typing in other conversations and your own typing echo', async () => {
    await live();
    act(() => { fakeSocket.trigger('typing', { conversationId: 'other', userId: 'u2', name: 'Ravi', isTyping: true }); fakeSocket.trigger('typing', { conversationId: 'c1', userId: 'me', name: 'Asha Rao', isTyping: true }); });
    expect(screen.queryByTestId('typing-indicator')).not.toBeInTheDocument();
  });

  it('emits typing start (throttled) and stop while you type', async () => {
    setup();
    const user = userEvent.setup();
    mount(<Composer conversationId="c1" disabledReason={null} canAnnounce={false} replyTo={null} onCancelReply={() => undefined} editing={null} onCancelEdit={() => undefined} onSend={async () => undefined} onSaveEdit={async () => undefined} />);
    await user.type(screen.getByLabelText('Message'), 'hello');
    const starts = fakeSocket.emit.mock.calls.filter((c) => c[0] === 'typing:start');
    expect(starts).toHaveLength(1);                 // five keystrokes, one event
    expect(starts[0]![1]).toEqual({ conversationId: 'c1' });
    await user.clear(screen.getByLabelText('Message'));
    expect(fakeSocket.emit.mock.calls.some((c) => c[0] === 'typing:stop')).toBe(true);
  });

  it('updates read receipts live: sent -> delivered -> read', async () => {
    setup();
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([mine({ id: 'm-own', seq: 4, body: 'did you see it?' })]));
    mount(<><ChatRealtime /><ChatPage /></>, '/app/messages/c1');
    const own = await screen.findByText('did you see it?');
    expect(within(own.closest('li')!).getByRole('img', { name: 'Sent' })).toBeInTheDocument();
    act(() => fakeSocket.trigger('receipt:update', { conversationId: 'c1', userId: 'u2', kind: 'delivered', seq: 4 }));
    expect(await within(own.closest('li')!).findByRole('img', { name: 'Delivered' })).toBeInTheDocument();
    act(() => fakeSocket.trigger('receipt:update', { conversationId: 'c1', userId: 'u2', kind: 'read', seq: 4 }));
    const read = await within(own.closest('li')!).findByRole('img', { name: 'Read' });
    expect(read).toHaveAttribute('data-status', 'read');
  });

  it('applies edits, deletions and reactions pushed by others', async () => {
    setup();
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([msg({ id: 'x1', seq: 3, body: 'original' })]));
    mount(<><ChatRealtime /><ChatPage /></>, '/app/messages/c1');
    await screen.findByText('original');
    act(() => fakeSocket.trigger('message:updated', { ...msg({ id: 'x1', seq: 3, body: 'revised' }), editedAt: new Date().toISOString() }));
    expect(await screen.findByText('revised')).toBeInTheDocument();
    act(() => fakeSocket.trigger('reaction:update', { conversationId: 'c1', messageId: 'x1', userId: 'u2', emoji: '🎉', action: 'add', reactions: [{ emoji: '🎉', count: 1 }] }));
    expect(await screen.findByRole('button', { name: /🎉 1 reaction$/ })).toBeInTheDocument();
    act(() => fakeSocket.trigger('message:deleted', { id: 'x1', conversationId: 'c1', seq: 3 }));
    expect(await screen.findByText('This message was deleted')).toBeInTheDocument();
  });

  it('shows a reconnecting banner while the socket is down and catches up on reconnect', async () => {
    setup();
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([msg()]));
    mount(<><ChatRealtime /><ChatPage /></>, '/app/messages/c1');
    await screen.findByLabelText('Message');
    act(() => fakeSocket.trigger('disconnect'));
    expect(await screen.findByText(/Reconnecting/)).toBeInTheDocument();
    const before = vi.mocked(chatApi.messages).mock.calls.length;
    act(() => fakeSocket.trigger('connect'));
    await waitFor(() => expect(screen.queryByText(/Reconnecting/)).not.toBeInTheDocument());
    expect(fakeSocket.emit).toHaveBeenCalledWith('chat:sync', expect.any(Function));
    await waitFor(() => expect(vi.mocked(chatApi.messages).mock.calls.length).toBeGreaterThan(before));
  });

  it('leaves the conversation screen when the server removes you from it', async () => {
    setup();
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([msg()]));
    mount(<><ChatRealtime /><ChatPage /></>, '/app/messages/c1');
    await screen.findByLabelText('Message');
    act(() => fakeSocket.trigger('conversation:removed', { conversationId: 'c1', reason: 'removed' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/app\/messages$/));
  });
});

describe('reactions, replies, editing, deleting, reporting', () => {
  const open = async (items = [msg({ id: 'r1', body: 'react to me' })]) => {
    setup(); vi.spyOn(chatApi, 'messages').mockResolvedValue(page(items));
    const user = userEvent.setup(); mount(<ChatPage />, '/app/messages/c1'); await screen.findByRole('log', { name: 'Messages' }); await screen.findAllByRole('button', { name: 'Reply' }); return user;
  };

  it('adds and removes a reaction optimistically', async () => {
    const react = vi.spyOn(chatApi, 'react').mockResolvedValue(undefined as never); const unreact = vi.spyOn(chatApi, 'unreact').mockResolvedValue(undefined as never);
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'Add reaction' }));
    await user.click(screen.getByRole('button', { name: 'React with 👍' }));
    expect(react).toHaveBeenCalledWith('r1', '👍');
    const chip = await screen.findByRole('button', { name: /👍 1 reaction, including yours/ });
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    await user.click(chip);
    expect(unreact).toHaveBeenCalledWith('r1', '👍');
    await waitFor(() => expect(screen.queryByRole('button', { name: /👍/, pressed: true })).not.toBeInTheDocument());
  });

  it('rolls a reaction back and tells the user when the server refuses it', async () => {
    vi.spyOn(chatApi, 'react').mockRejectedValue(new ApiError(409, 'REACTION_LIMIT', 'You have reached the reaction limit'));
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'Add reaction' }));
    await user.click(screen.getByRole('button', { name: 'React with ❤️' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('You have reached the reaction limit'));
    expect(screen.queryByRole('button', { name: /❤️ 1/ })).not.toBeInTheDocument();
  });

  it('shows a reply preview in the composer, sends replyToId, and can be cancelled', async () => {
    const send = vi.spyOn(chatApi, 'send').mockImplementation(async (_i, b) => mine({ id: 's', body: b.body ?? '', clientMessageId: b.clientMessageId, seq: 9 }));
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'Reply' }));
    expect(screen.getByText('Replying to Ravi Kumar')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel reply' }));
    expect(screen.queryByText('Replying to Ravi Kumar')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reply' }));
    await user.type(screen.getByLabelText('Message'), 'answer{Enter}');
    expect(send.mock.calls[0]![1]).toMatchObject({ body: 'answer', replyToId: 'r1' });
  });

  it('edits your own message through the composer', async () => {
    const edit = vi.spyOn(chatApi, 'edit').mockImplementation(async (id, body) => mine({ id, body, seq: 3, editedAt: new Date().toISOString() }));
    const user = await open([mine({ id: 'own1', body: 'typo' })]);
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Edit' }));
    const box = screen.getByLabelText('Message');
    expect(box).toHaveValue('typo');
    await user.clear(box); await user.type(box, 'fixed{Enter}');
    expect(edit).toHaveBeenCalledWith('own1', 'fixed');
    expect(await screen.findByText('fixed')).toBeInTheDocument();
  });

  it('offers Edit only on your own messages and Report only on others\'', async () => {
    const user = await open([msg({ id: 'o', body: 'theirs' }), mine({ id: 'm', body: 'mine' })]);
    const menus = screen.getAllByRole('button', { name: 'More actions' });
    await user.click(menus[0]!);
    expect(screen.queryByRole('menuitem', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Report' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument(); // plain members cannot delete others' messages
    await user.keyboard('{Escape}');
    await user.click(screen.getAllByRole('button', { name: 'More actions' })[1]!);
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Report' })).not.toBeInTheDocument();
  });

  it('confirms before deleting, then removes the message', async () => {
    const del = vi.spyOn(chatApi, 'remove').mockResolvedValue(undefined as never);
    const user = await open([mine({ id: 'del1', body: 'regret' })]);
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(del).not.toHaveBeenCalled();
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('del1'));
    expect(await screen.findByText('This message was deleted')).toBeInTheDocument();
  });

  it('reports a message with a reason', async () => {
    const report = vi.spyOn(chatApi, 'report').mockResolvedValue(undefined as never);
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Report' }));
    const dlg = await screen.findByRole('dialog', { name: 'Report message' });
    await user.selectOptions(within(dlg).getByLabelText('Reason'), 'harassment');
    await user.type(within(dlg).getByLabelText(/Details/), 'keeps happening');
    await user.click(within(dlg).getByRole('button', { name: 'Submit report' }));
    await waitFor(() => expect(report).toHaveBeenCalledWith('r1', { reason: 'harassment', details: 'keeps happening' }));
  });

  it('renders message text as inert text (no markup execution) and only links http(s) URLs', async () => {
    await open([msg({ body: '<img src=x onerror=alert(1)> visit https://example.com/page. or javascript:alert(1)' })]);
    const body = await screen.findByText((_, el) => el?.tagName === 'SPAN' && /visit/.test(el.textContent ?? '') && !!el.querySelector('a'));
    expect(body.querySelector('img')).toBeNull();
    expect(body).toHaveTextContent('<img src=x onerror=alert(1)>');
    const link = within(body).getByRole('link', { name: 'https://example.com/page' });
    expect(link).toHaveAttribute('href', 'https://example.com/page');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
    expect(link).toHaveAttribute('target', '_blank');
    expect(within(body).queryByRole('link', { name: /javascript/ })).toBeNull();
  });
});

describe('attachments', () => {
  const att = { id: 'a1', name: 'poster.png', mimeType: 'image/png', size: 2048, kind: 'image' as const };
  const mountComposer = (onSend = vi.fn(async () => undefined)) => {
    const user = userEvent.setup();
    mount(<Composer conversationId="c1" disabledReason={null} canAnnounce={false} replyTo={null} onCancelReply={() => undefined} editing={null} onCancelEdit={() => undefined} onSend={onSend} onSaveEdit={async () => undefined} />);
    return { user, onSend, input: screen.getByTestId('file-input') as HTMLInputElement };
  };

  it('uploads a chosen file, shows it as a chip, and sends it with the message', async () => {
    const upload = vi.spyOn(chatApi, 'upload').mockResolvedValue(att);
    const { user, onSend, input } = mountComposer();
    await user.upload(input, new File(['png-bytes'], 'poster.png', { type: 'image/png' }));
    expect(upload).toHaveBeenCalledWith('c1', expect.objectContaining({ name: 'poster.png' }));
    const list = await screen.findByRole('list', { name: 'Attachments to send' });
    expect(within(list).getByText('poster.png')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Message'), 'poster for review{Enter}');
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ body: 'poster for review', attachmentIds: ['a1'], attachments: [att] }));
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Attachments to send' })).not.toBeInTheDocument());
  });

  it('allows sending an attachment without any text, but only after the upload finished', async () => {
    let finish: (a: typeof att) => void = () => undefined;
    vi.spyOn(chatApi, 'upload').mockImplementation(() => new Promise((res) => { finish = res; }));
    const { user, input } = mountComposer();
    await user.upload(input, new File(['x'], 'poster.png', { type: 'image/png' }));
    expect(screen.getByLabelText('Uploading')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
    await act(async () => finish(att));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled());
  });

  it('rejects unsupported types, oversized files and empty files before uploading', async () => {
    const upload = vi.spyOn(chatApi, 'upload');
    const { input } = mountComposer();
    fireEvent.change(input, { target: { files: [new File(['MZ'], 'virus.exe')] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('not a supported file type');
    const big = new File(['x'], 'huge.png', { type: 'image/png' }); Object.defineProperty(big, 'size', { value: 6 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [big] } });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('too large'));
    fireEvent.change(input, { target: { files: [new File([], 'empty.pdf')] } });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('is empty'));
    expect(upload).not.toHaveBeenCalled();
  });

  it('caps a message at five attachments', async () => {
    vi.spyOn(chatApi, 'upload').mockImplementation(async (_c, f) => ({ ...att, id: f.name, name: f.name }));
    const { user, input } = mountComposer();
    await user.upload(input, Array.from({ length: 6 }, (_, i) => new File(['x'], `f${i}.png`, { type: 'image/png' })));
    expect(await screen.findByRole('alert')).toHaveTextContent('up to 5 files');
    expect(await screen.findAllByRole('button', { name: /^Remove f/ })).toHaveLength(5);
  });

  it('shows a failed upload with its reason and lets the user retry or remove it', async () => {
    const upload = vi.spyOn(chatApi, 'upload').mockRejectedValueOnce(new ApiError(415, 'UNSUPPORTED_FILE_TYPE', 'This file does not match its extension')).mockResolvedValue(att);
    const { user, input } = mountComposer();
    await user.upload(input, new File(['x'], 'poster.png', { type: 'image/png' }));
    expect(await screen.findByText('This file does not match its extension')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    await user.click(await screen.findByRole('button', { name: 'Remove poster.png' }));
    expect(screen.queryByRole('list', { name: 'Attachments to send' })).not.toBeInTheDocument();
  });

  it('previews images in the thread and downloads documents with the authenticated fetch', async () => {
    setup();
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([msg({ body: 'files', attachments: [att, { id: 'a2', name: 'brief.pdf', mimeType: 'application/pdf', size: 1_500_000, kind: 'document' }] })]));
    const dl = vi.spyOn(chatApi, 'download').mockResolvedValue({ blob: new Blob(['x']), filename: 'x' });
    const user = userEvent.setup();
    mount(<ChatPage />, '/app/messages/c1');
    const img = await screen.findByRole('img', { name: 'poster.png' });
    expect(img).toHaveAttribute('src', 'blob:preview');
    expect(dl).toHaveBeenCalledWith('a1', true);                          // image fetched for inline preview
    await user.click(screen.getByRole('button', { name: 'Preview poster.png' }));
    expect(await screen.findByRole('dialog', { name: 'poster.png' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    const pdf = screen.getByRole('button', { name: 'Download brief.pdf' });
    expect(pdf).toHaveTextContent('1.4 MB');
    expect(dl).not.toHaveBeenCalledWith('a2', true);                      // documents are not preloaded
  });

  it('tells the user when a download fails', async () => {
    setup();
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([msg({ body: 'doc', attachments: [{ id: 'a2', name: 'brief.pdf', mimeType: 'application/pdf', size: 10, kind: 'document' }] })]));
    vi.spyOn(chatApi, 'download').mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'The file is no longer available'));
    const user = userEvent.setup();
    mount(<ChatPage />, '/app/messages/c1');
    await user.click(await screen.findByRole('button', { name: 'Download brief.pdf' }));
    expect(await screen.findByText('The file is no longer available')).toBeInTheDocument();
  });
});

describe('emoji picker', () => {
  it('inserts the chosen emoji at the cursor, supports search, and closes with Escape', async () => {
    const user = userEvent.setup();
    mount(<Composer conversationId="c1" disabledReason={null} canAnnounce={false} replyTo={null} onCancelReply={() => undefined} editing={null} onCancelEdit={() => undefined} onSend={async () => undefined} onSaveEdit={async () => undefined} />);
    const box = screen.getByLabelText('Message');
    await user.type(box, 'great job');
    await user.click(screen.getByRole('button', { name: 'Add emoji' }));
    const picker = screen.getByRole('dialog', { name: 'Emoji picker' });
    await user.type(within(picker).getByLabelText('Search emoji'), 'party');
    await user.click(within(picker).getByRole('option', { name: 'party celebrate' }));
    expect((box as HTMLTextAreaElement).value).toContain('🥳');
    expect(screen.queryByRole('dialog', { name: 'Emoji picker' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add emoji' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Emoji picker' })).not.toBeInTheDocument();
  });
});

describe('conversation details & settings', () => {
  const members = { items: [
    { userId: 'me', name: 'Asha Rao', userRole: 'student', role: 'member' as const, joinedAt: '', silenced: false, external: false, online: true, lastSeenAt: null, isMe: true },
    { userId: 'u9', name: 'Meera Nair', userRole: 'student', role: 'member' as const, joinedAt: '', silenced: false, external: false, online: false, lastSeenAt: null, isMe: false },
  ], meta: { page: 1, limit: 20, total: 2, totalPages: 1 } };

  it('mutes and archives a conversation for the current user only', async () => {
    setup();
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([msg()]));
    vi.spyOn(chatApi, 'members').mockResolvedValue(members);
    const upd = vi.spyOn(chatApi, 'updateMine').mockResolvedValue(ravi);
    const user = userEvent.setup();
    mount(<ChatPage />, '/app/messages/c1');
    await user.click(await screen.findByRole('button', { name: 'Conversation details' }));
    await user.selectOptions(await screen.findByLabelText('Mute notifications'), '8h');
    expect(upd).toHaveBeenCalledWith('c1', { mute: '8h' });
    await user.click(screen.getByRole('button', { name: /Archive conversation/ }));
    expect(upd).toHaveBeenCalledWith('c1', { archived: true });
  });

  it('lets a moderator manage members and policy; ordinary members see no controls', async () => {
    const ch = conv({ id: 'c2', type: 'channel', name: 'Core Team', direct: null, isModerator: true, memberCount: 2, channelKind: 'custom', audience: 'invite' });
    setup([ch]);
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([msg({ conversationId: 'c2' })]));
    vi.spyOn(chatApi, 'members').mockResolvedValue(members);
    vi.spyOn(chatApi, 'reports').mockResolvedValue({ items: [], meta: { page: 1, limit: 20, total: 0, totalPages: 1 } });
    const remove = vi.spyOn(chatApi, 'removeMember').mockResolvedValue(undefined as never);
    const update = vi.spyOn(chatApi, 'update').mockResolvedValue(ch);
    const user = userEvent.setup();
    const a = mount(<ChatPage />, '/app/messages/c2');
    await user.click(await screen.findByRole('button', { name: 'Conversation details' }));
    expect(await screen.findByRole('button', { name: /Invite/ })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Who can post'), 'admins_only');
    expect(update).toHaveBeenCalledWith('c2', { postingPolicy: 'admins_only' });
    expect(screen.queryByRole('button', { name: 'Remove Asha Rao' })).not.toBeInTheDocument(); // not yourself
    await user.click(await screen.findByRole('button', { name: 'Remove Meera Nair' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('c2', 'u9'));
    a.unmount();

    const plain = conv({ id: 'c2', type: 'channel', name: 'Core Team', direct: null, isModerator: false, memberCount: 2 });
    setup([plain]);
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([msg({ conversationId: 'c2' })]));
    mount(<ChatPage />, '/app/messages/c2');
    await user.click(await screen.findByRole('button', { name: 'Conversation details' }));
    await screen.findByRole('list', { name: 'Members' });
    expect(screen.queryByRole('button', { name: /Invite/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Who can post')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove Meera Nair' })).not.toBeInTheDocument();
  });

  it('searches messages in the conversation and highlights the match', async () => {
    setup();
    vi.spyOn(chatApi, 'messages').mockResolvedValue(page([msg()]));
    const search = vi.spyOn(chatApi, 'search').mockResolvedValue({ items: [{ ...msg({ id: 'h1', body: 'bring your laptop' }), conversation: { id: 'c1', type: 'direct', name: null } }], meta: { page: 1, limit: 30, total: 1, totalPages: 1 } });
    const user = userEvent.setup();
    mount(<ChatPage />, '/app/messages/c1');
    await user.click(await screen.findByRole('button', { name: 'Search in conversation' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search messages' }), 'lap');
    expect(await screen.findByText('lap', { selector: 'mark' })).toBeInTheDocument();
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'lap', conversationId: 'c1' }));
    await user.click(screen.getByRole('radio', { name: 'All conversations' }));
    await waitFor(() => expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ conversationId: undefined })));
  });
});

