import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { aiApi, parseSseBlock, streamChat, streamRegenerate } from '@/lib/ai';
import { conv, msg, STATUS_OFF, STATUS_OK } from './ai.fixtures';
import { renderPage } from './utils';

vi.mock('@/features/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'Asha Rao', role: 'student' } }) }));
vi.mock('@/lib/ai', async (orig) => ({ ...(await orig<typeof import('@/lib/ai')>()), streamChat: vi.fn(), streamRegenerate: vi.fn() }));
import AssistantPage from '@/pages/ai/AssistantPage';

const mount = (route = '/app/ai/assistant') => renderPage(<AssistantPage />, { route, path: '/app/ai/assistant/:conversationId?' });
const SUGGESTIONS = ['What should I learn first to become a Backend Developer?', 'How do I write a strong resume as a college student?'];

beforeEach(() => {
  vi.restoreAllMocks();
  vi.mocked(streamChat).mockReset(); vi.mocked(streamRegenerate).mockReset();
  vi.spyOn(aiApi, 'status').mockResolvedValue(STATUS_OK);
  vi.spyOn(aiApi, 'suggestions').mockResolvedValue(SUGGESTIONS);
  vi.spyOn(aiApi, 'conversations').mockResolvedValue({ data: [], meta: { page: 1, limit: 50, total: 0, totalPages: 1 } });
  vi.spyOn(aiApi, 'messages').mockResolvedValue({ items: [], hasMore: false, conversation: conv('c1', 'Chat') });
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
});

/** Simulates the server's SSE stream: meta -> deltas -> done. */
const fakeStream = (answer: string, opts: { redacted?: boolean; id?: string } = {}) => vi.mocked(streamChat).mockImplementation(async (body, h) => {
  const c = conv(opts.id ?? 'c1', body.message.slice(0, 30));
  h.onMeta?.({ conversation: c, userMessage: msg('u1', 1, 'user', body.message) as never, redacted: !!opts.redacted });
  for (const piece of answer.match(/.{1,6}/gs) ?? []) h.onDelta?.(piece);
  h.onDone?.({ conversation: c, userMessage: msg('u1', 1, 'user', body.message), assistantMessage: msg('a1', 2, 'assistant', answer), redacted: false } as never);
});

describe('AI assistant: chat', () => {
  it('shows the welcome state with personalised suggested questions and sends one when clicked', async () => {
    fakeStream('Learn **Node.js** first.');
    vi.spyOn(aiApi, 'messages').mockResolvedValue({ items: [msg('u1', 1, 'user', SUGGESTIONS[0]!), msg('a1', 2, 'assistant', 'Learn **Node.js** first.')], hasMore: false, conversation: conv('c1', 'x') });
    mount();
    expect(await screen.findByRole('heading', { name: /how can i help/i })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: SUGGESTIONS[0]! }));
    await waitFor(() => expect(streamChat).toHaveBeenCalledWith({ message: SUGGESTIONS[0], conversationId: undefined }, expect.any(Object), expect.any(AbortSignal)));
    const strong = await screen.findByText('Node.js'); // rendered as Markdown bold, not literal asterisks
    expect(strong.tagName).toBe('STRONG');
  });

  it('streams the answer progressively, sends on Enter, keeps Shift+Enter for new lines, and clears the box', async () => {
    let release!: () => void; const gate = new Promise<void>((r) => (release = r));
    vi.mocked(streamChat).mockImplementation(async (body, h) => {
      h.onMeta?.({ conversation: conv('c1', 'Hi'), userMessage: msg('u1', 1, 'user', body.message) as never, redacted: false });
      h.onDelta?.('Part one. '); await gate; h.onDelta?.('Part two.');
      h.onDone?.({} as never);
    });
    let finished = false;
    vi.spyOn(aiApi, 'messages').mockImplementation(async () => ({ items: finished ? [msg('u1', 1, 'user', 'Hi there'), msg('a1', 2, 'assistant', 'Part one. Part two.')] : [msg('u1', 1, 'user', 'Hi there')], hasMore: false, conversation: conv('c1', 'Hi') }));
    mount();
    const box = await screen.findByRole('textbox', { name: /message the ai assistant/i });
    await userEvent.type(box, 'Hi{Shift>}{Enter}{/Shift}there');
    expect(box).toHaveValue('Hi\nthere');
    await userEvent.clear(box); await userEvent.type(box, 'Hi there{Enter}');
    expect(box).toHaveValue('');
    expect(await screen.findByText(/Part one\./)).toBeInTheDocument(); // visible while still streaming
    expect(screen.getAllByText('Hi there')).toHaveLength(1); // the saved question and the optimistic copy are never shown twice
    expect(screen.queryByText(/Part two\./)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /stop generating/i })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /message the ai assistant/i })).toBeInTheDocument();
    finished = true; release();
    await waitFor(() => expect(screen.getByText(/Part one\. Part two\./)).toBeInTheDocument()); // the bubble is swapped for the saved message
    await waitFor(() => expect(screen.getByRole('button', { name: /send message/i })).toBeInTheDocument());
  });

  it('lets the student stop a response in progress', async () => {
    vi.mocked(streamChat).mockImplementation((_b, h, signal) => new Promise((_res, rej) => {
      h.onMeta?.({ conversation: conv('c1', 'Hi'), userMessage: msg('u1', 1, 'user', 'Long please') as never, redacted: false }); h.onDelta?.('Starting…');
      signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    mount();
    await userEvent.type(await screen.findByRole('textbox', { name: /message the ai assistant/i }), 'Long please{Enter}');
    await userEvent.click(await screen.findByRole('button', { name: /stop generating/i }));
    await waitFor(() => expect(screen.getByRole('button', { name: /send message/i })).toBeInTheDocument());
    expect(screen.queryByText('Starting…')).not.toBeInTheDocument(); // the server keeps the partial; the page reloads it from there
  });

  it('shows a masking notice when sensitive data was removed from the message', async () => {
    fakeStream('Never share card numbers.', { redacted: true });
    mount();
    await userEvent.type(await screen.findByRole('textbox', { name: /message the ai assistant/i }), 'my card is 4111 1111 1111 1111{Enter}');
    expect(await screen.findByText(/were masked before being sent/i)).toBeInTheDocument();
  });

  it('copies an AI response and a code block', async () => {
    vi.spyOn(aiApi, 'conversations').mockResolvedValue({ data: [conv('c1', 'Code help')], meta: { page: 1, limit: 50, total: 1, totalPages: 1 } });
    vi.spyOn(aiApi, 'messages').mockResolvedValue({ items: [msg('u1', 1, 'user', 'Show me code'), msg('a1', 2, 'assistant', 'Here:\n\n```js\nconsole.log("hi")\n```')], hasMore: false, conversation: conv('c1', 'Code help') });
    mount('/app/ai/assistant/c1');
    await userEvent.click(await screen.findByRole('button', { name: /copy response/i }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('Here:\n\n```js\nconsole.log("hi")\n```');
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: /copy code/i }));
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith('console.log("hi")');
    expect(screen.getByText('js')).toBeInTheDocument(); // language label on the code block
  });

  it('renders AI markdown safely: raw HTML, scripts, images and javascript: links are neutralised', async () => {
    const evil = '<script>window.__pwned=1</script><img src=x onerror=alert(1)>\n\n[click](javascript:alert(1)) and [ok](https://example.com)\n\n![track](https://evil.example/p.png)';
    vi.spyOn(aiApi, 'messages').mockResolvedValue({ items: [msg('a1', 2, 'assistant', evil)], hasMore: false, conversation: conv('c1', 'x') });
    const { container } = mount('/app/ai/assistant/c1');
    await screen.findByRole('link', { name: 'ok' });
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
    const links = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(links).toEqual(['https://example.com']);
    expect(screen.getByRole('link', { name: 'ok' })).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  it('regenerates the latest answer', async () => {
    vi.spyOn(aiApi, 'messages').mockResolvedValue({ items: [msg('u1', 1, 'user', 'Q'), msg('a1', 2, 'assistant', 'Old answer')], hasMore: false, conversation: conv('c1', 'Q') });
    vi.mocked(streamRegenerate).mockImplementation(async (_id, h) => { h.onMeta?.({ conversation: conv('c1', 'Q'), userMessage: null, redacted: false }); h.onDelta?.('New answer'); h.onDone?.({} as never); });
    mount('/app/ai/assistant/c1');
    expect(await screen.findByText('Old answer')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /regenerate/i }));
    await waitFor(() => expect(streamRegenerate).toHaveBeenCalledWith('c1', expect.any(Object), expect.any(AbortSignal)));
  });

  it('limits the message length and disables Send for an empty draft', async () => {
    mount();
    const box = await screen.findByRole('textbox', { name: /message the ai assistant/i });
    expect(box).toHaveAttribute('maxLength', '4000');
    expect(screen.getByRole('button', { name: /send message/i })).toBeDisabled();
    await userEvent.type(box, '   ');
    expect(screen.getByRole('button', { name: /send message/i })).toBeDisabled();
  });
});

describe('AI assistant: errors and configuration', () => {
  it('tells the student when AI is not configured and disables the composer (no pretending)', async () => {
    vi.spyOn(aiApi, 'status').mockResolvedValue(STATUS_OFF);
    mount();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/AI features are not configured/i);
    expect(alert).toHaveTextContent('AI_API_KEY');
    expect(screen.getByRole('textbox', { name: /message the ai assistant/i })).toBeDisabled();
    expect(screen.queryByRole('button', { name: SUGGESTIONS[0]! })).not.toBeInTheDocument();
  });

  it('shows an error with a retry when the stream fails mid-answer, and retrying regenerates', async () => {
    vi.mocked(streamChat).mockImplementation(async (body, h) => { h.onMeta?.({ conversation: conv('c1', 'Hi'), userMessage: msg('u1', 1, 'user', body.message) as never, redacted: false }); h.onError?.({ code: 'AI_PROVIDER_UNAVAILABLE', message: 'The AI provider is temporarily unavailable. Please try again shortly.' }); });
    vi.mocked(streamRegenerate).mockImplementation(async (_id, h) => { h.onDelta?.('Recovered'); h.onDone?.({} as never); });
    mount();
    await userEvent.type(await screen.findByRole('textbox', { name: /message the ai assistant/i }), 'Hello{Enter}');
    const alert = await screen.findByText(/temporarily unavailable/i);
    expect(alert.closest('[role="alert"]')).toHaveTextContent(/could not answer/i);
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    await waitFor(() => expect(streamRegenerate).toHaveBeenCalled());
  });

  it('shows the server’s message for limit and pre-stream errors', async () => {
    vi.mocked(streamChat).mockRejectedValue(new ApiError(429, 'AI_LIMIT_REACHED', 'You have reached today’s limit of 150 AI requests.'));
    mount();
    await userEvent.type(await screen.findByRole('textbox', { name: /message the ai assistant/i }), 'Hello{Enter}');
    expect(await screen.findByText(/reached today’s limit of 150/i)).toBeInTheDocument();
  });

  it('shows a loading skeleton, then an error with Retry when history fails to load', async () => {
    vi.spyOn(aiApi, 'conversations').mockResolvedValue({ data: [conv('c1', 'Resume tips')], meta: { page: 1, limit: 50, total: 1, totalPages: 1 } });
    const messages = vi.spyOn(aiApi, 'messages').mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Something went wrong')).mockResolvedValue({ items: [msg('a1', 2, 'assistant', 'Loaded now')], hasMore: false, conversation: conv('c1', 'Resume tips') });
    mount('/app/ai/assistant/c1');
    expect(await screen.findByText(/something went wrong/i)).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: /retry|try again/i })[0]!);
    expect(await screen.findByText('Loaded now')).toBeInTheDocument();
    expect(messages).toHaveBeenCalledTimes(2);
  });
});

describe('AI assistant: conversation history', () => {
  const list = [conv('c1', 'Resume tips'), conv('c2', 'Backend roadmap')];
  beforeEach(() => { vi.spyOn(aiApi, 'conversations').mockImplementation(async (q) => ({ data: list.filter((c) => !q?.q || c.title.toLowerCase().includes(q.q.toLowerCase())), meta: { page: 1, limit: 50, total: 2, totalPages: 1 } })); });

  it('lists previous conversations, opens one, and continues it', async () => {
    vi.spyOn(aiApi, 'messages').mockImplementation(async (id) => ({ items: [msg(`u-${id}`, 1, 'user', `Question in ${id}`), msg(`a-${id}`, 2, 'assistant', `Answer in ${id}`)], hasMore: false, conversation: conv(id, 'x') }));
    fakeStream('Follow-up answer', { id: 'c2' });
    mount();
    const nav = await screen.findByRole('navigation', { name: /conversation history/i });
    expect(await within(nav).findByText('Resume tips')).toBeInTheDocument();
    await userEvent.click(within(nav).getByRole('button', { name: /^backend roadmap/i }));
    expect(await screen.findByText('Answer in c2')).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: /message the ai assistant/i }), 'And then?{Enter}');
    await waitFor(() => expect(streamChat).toHaveBeenCalledWith({ message: 'And then?', conversationId: 'c2' }, expect.any(Object), expect.any(AbortSignal)));
  });

  it('searches conversations server-side', async () => {
    mount();
    await userEvent.type(await screen.findByRole('searchbox', { name: /search conversations/i }), 'backend');
    await waitFor(() => expect(aiApi.conversations).toHaveBeenLastCalledWith({ q: 'backend', limit: 50 }));
    const nav = screen.getByRole('navigation', { name: /conversation history/i });
    await waitFor(() => expect(within(nav).queryByText('Resume tips')).not.toBeInTheDocument());
  });

  it('renames a conversation', async () => {
    const rename = vi.spyOn(aiApi, 'renameConversation').mockResolvedValue(conv('c1', 'Better title'));
    mount();
    await userEvent.click(await screen.findByRole('button', { name: /rename conversation resume tips/i }));
    const input = await screen.findByRole('textbox', { name: /conversation title/i });
    await userEvent.clear(input); await userEvent.type(input, 'Better title');
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(rename).toHaveBeenCalledWith('c1', 'Better title'));
  });

  it('deletes one conversation only after confirmation', async () => {
    const del = vi.spyOn(aiApi, 'deleteConversation').mockResolvedValue({ deleted: true });
    mount();
    await userEvent.click(await screen.findByRole('button', { name: /delete conversation resume tips/i }));
    expect(del).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole('button', { name: /^delete conversation$/i }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('c1'));
  });

  it('cancelling the confirmation deletes nothing', async () => {
    const del = vi.spyOn(aiApi, 'deleteConversation').mockResolvedValue({ deleted: true });
    mount();
    await userEvent.click(await screen.findByRole('button', { name: /delete conversation backend roadmap/i }));
    await userEvent.click(await screen.findByRole('button', { name: /cancel/i }));
    expect(del).not.toHaveBeenCalled();
  });

  it('clears the whole chat history after confirmation', async () => {
    const clear = vi.spyOn(aiApi, 'clearConversations').mockResolvedValue({ conversations: 2, messages: 4 });
    mount();
    await userEvent.click(await screen.findByRole('button', { name: /clear chat history/i }));
    expect(await screen.findByText(/permanently deleted/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /clear everything/i }));
    await waitFor(() => expect(clear).toHaveBeenCalled());
  });

  it('loads earlier messages with the cursor', async () => {
    const messages = vi.spyOn(aiApi, 'messages')
      .mockResolvedValueOnce({ items: [msg('m3', 3, 'user', 'Newest question'), msg('m4', 4, 'assistant', 'Newest answer')], hasMore: true, conversation: conv('c1', 'x') })
      .mockResolvedValueOnce({ items: [msg('m1', 1, 'user', 'Oldest question'), msg('m2', 2, 'assistant', 'Oldest answer')], hasMore: false, conversation: conv('c1', 'x') });
    mount('/app/ai/assistant/c1');
    await userEvent.click(await screen.findByRole('button', { name: /load earlier messages/i }));
    expect(await screen.findByText('Oldest question')).toBeInTheDocument();
    expect(messages).toHaveBeenLastCalledWith('c1', { limit: 50, before: 3 });
    await waitFor(() => expect(screen.queryByRole('button', { name: /load earlier messages/i })).not.toBeInTheDocument());
  });
});

describe('SSE parsing', () => {
  it('parses events, multi-line data and CRLF, and ignores comments and bad JSON', () => {
    expect(parseSseBlock('event: delta\ndata: {"text":"hi"}')).toEqual({ event: 'delta', data: { text: 'hi' } });
    expect(parseSseBlock('event: meta\r\ndata: {"a":\r\ndata: 1}')).toEqual({ event: 'meta', data: { a: 1 } });
    expect(parseSseBlock(': keep-alive')).toBeNull();
    expect(parseSseBlock('event: delta\ndata: {not json')).toBeNull();
    expect(parseSseBlock('data: {"x":1}')).toEqual({ event: 'message', data: { x: 1 } });
  });
});
