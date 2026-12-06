import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isValidEmoji } from '@campusx/shared';
import { checkFile } from '@/features/chat/Composer';
import { Highlight, LinkifiedText, ReceiptTicks, dayLabel, fileSize, initials, lastSeenLabel, listTime } from '@/features/chat/chat-ui';
import { chatStore } from '@/lib/chat-store';
import { EMOJI_GROUPS } from '@/lib/emoji';
import { newClientId } from '@/lib/chat';

const NOW = new Date('2026-11-23T15:00:00');

describe('formatting helpers', () => {
  it('labels days, list times and last-seen text', () => {
    expect(dayLabel('2026-11-23T09:00:00', NOW)).toBe('Today');
    expect(dayLabel('2026-11-22T09:00:00', NOW)).toBe('Yesterday');
    expect(listTime('2026-11-22T09:00:00', NOW)).toBe('Yesterday');
    expect(listTime('2026-11-18T09:00:00', NOW)).toMatch(/Wed/);
    expect(listTime('2026-10-01T09:00:00', NOW)).toMatch(/1 Oct|Oct 1/);
    expect(lastSeenLabel(null, NOW)).toBeNull();
    expect(lastSeenLabel('2026-11-23T14:59:40', NOW)).toBe('last seen just now');
    expect(lastSeenLabel('2026-11-23T14:30:00', NOW)).toBe('last seen 30 min ago');
    expect(lastSeenLabel('2026-11-23T08:05:00', NOW)).toMatch(/^last seen today at/);
    expect(lastSeenLabel('2026-11-22T08:05:00', NOW)).toMatch(/^last seen yesterday at/);
  });
  it('formats file sizes and initials', () => {
    expect([fileSize(512), fileSize(2048), fileSize(1_500_000)]).toEqual(['512 B', '2 KB', '1.4 MB']);
    expect(initials('Asha Rao')).toBe('AR'); expect(initials('  ')).toBe('?'); expect(initials('Madonna')).toBe('M');
  });
  it('generates client ids acceptable to the API', () => { for (let i = 0; i < 20; i++) expect(newClientId()).toMatch(/^[A-Za-z0-9_-]{8,64}$/); });
});

describe('LinkifiedText', () => {
  it('links http(s) URLs safely, trims trailing punctuation, and never links other schemes', () => {
    render(<LinkifiedText text="see https://a.com/x, http://b.org). also javascript:alert(1) and data:text/html,<b>" />);
    const links = screen.getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['https://a.com/x', 'http://b.org']);
    links.forEach((l) => { expect(l).toHaveAttribute('rel', 'noopener noreferrer nofollow'); expect(l).toHaveAttribute('target', '_blank'); });
  });
  it('renders HTML in text literally', () => {
    const { container } = render(<LinkifiedText text={'<script>alert(1)</script><b>bold</b>'} />);
    expect(container.querySelector('script, b')).toBeNull();
    expect(container).toHaveTextContent('<script>alert(1)</script><b>bold</b>');
  });
  it('Highlight marks every case-insensitive match', () => {
    const { container } = render(<Highlight text="Laptop, laptop and LAPTOP" query="laptop" />);
    expect(container.querySelectorAll('mark')).toHaveLength(3);
  });
});

describe('ReceiptTicks', () => {
  it('describes each state accessibly, including group read progress', () => {
    const { rerender } = render(<ReceiptTicks receipt={{ status: 'sent', delivered: 0, read: 0, total: 1 }} />);
    expect(screen.getByRole('img', { name: 'Sent' })).toBeInTheDocument();
    rerender(<ReceiptTicks receipt={{ status: 'delivered', delivered: 1, read: 0, total: 1 }} />);
    expect(screen.getByRole('img', { name: 'Delivered' })).toBeInTheDocument();
    rerender(<ReceiptTicks receipt={{ status: 'delivered', delivered: 8, read: 3, total: 10 }} />);
    expect(screen.getByRole('img', { name: 'Delivered — read by 3 of 10' })).toBeInTheDocument();
    rerender(<ReceiptTicks receipt={{ status: 'read', delivered: 1, read: 1, total: 1 }} />);
    expect(screen.getByRole('img', { name: 'Read' })).toHaveAttribute('data-status', 'read');
    rerender(<ReceiptTicks receipt={null} pending />);
    expect(screen.getByLabelText('Sending')).toBeInTheDocument();
    rerender(<ReceiptTicks receipt={null} failed />);
    expect(screen.getByRole('img', { name: 'Failed to send' })).toBeInTheDocument();
    rerender(<ReceiptTicks receipt={null} />);
    expect(screen.queryByRole('img')).toBeNull();
  });
});

describe('client-side file checks', () => {
  const file = (name: string, size = 100) => { const f = new File(['x'], name); Object.defineProperty(f, 'size', { value: size }); return f; };
  it('accepts allowed types within their limits', () => {
    for (const n of ['a.png', 'b.JPG', 'c.pdf', 'd.docx', 'e.xlsx', 'f.pptx', 'g.txt', 'h.csv', 'i.webp', 'j.gif']) expect(checkFile(file(n)), n).toBeNull();
    expect(checkFile(file('big.pdf', 10 * 1024 * 1024))).toBeNull();
  });
  it('rejects unsupported types, oversize images/documents and empty files', () => {
    for (const n of ['a.exe', 'b.svg', 'c.html', 'd.zip', 'noext', 'e.js']) expect(checkFile(file(n)), n).toMatch(/not a supported file type/);
    expect(checkFile(file('a.png', 5 * 1024 * 1024 + 1))).toMatch(/too large.*images/);
    expect(checkFile(file('a.pdf', 10 * 1024 * 1024 + 1))).toMatch(/too large.*documents/);
    expect(checkFile(file('a.pdf', 0))).toMatch(/empty/);
  });
});

describe('emoji data', () => {
  it('every picker emoji is accepted by the same validator the API uses', () => {
    for (const g of EMOJI_GROUPS) for (const x of g.emojis) expect(isValidEmoji(x.e), `${x.e} ${x.k}`).toBe(true);
  });
  it('validator rejects text, digits, markup and overlong input', () => {
    for (const bad of ['', 'a', '1', '#', '<b>', '👍a', '👍'.repeat(9)]) expect(isValidEmoji(bad), bad).toBe(false);
    for (const good of ['👍', '❤️', '👨‍👩‍👧', '🇮🇳', '👍🏽', '1️⃣']) expect(isValidEmoji(good), good).toBe(true);
  });
});

describe('chat store', () => {
  beforeEach(() => { chatStore.reset(); vi.useRealTimers(); });
  it('tracks typing per conversation and expires stale indicators on its own', () => {
    vi.useFakeTimers();
    chatStore.setTyping('c1', 'u2', 'Ravi', true);
    expect(Object.keys(chatStore.get().typing.c1!)).toEqual(['u2']);
    vi.advanceTimersByTime(6500);
    expect(Object.keys(chatStore.get().typing.c1!)).toEqual([]);
    vi.useRealTimers();
  });
  it('merges presence and resets cleanly', () => {
    chatStore.setPresence('u2', { online: true, lastSeenAt: null });
    chatStore.mergePresence({ u3: { online: false, lastSeenAt: '2026-11-23T10:00:00Z' } });
    expect(chatStore.get().presence).toMatchObject({ u2: { online: true }, u3: { online: false } });
    chatStore.reset();
    expect(chatStore.get().presence).toEqual({});
  });
});
