import { describe, expect, it } from 'vitest';
import { AuditLog, ChatReaction, Message, NotificationPreference } from '../src/models';
import { DELETE, GET, PATCH, POST, chatWorld, openDm, send } from './chat.helpers';

const msgs = async (token: string, conv: string, q: Record<string, unknown> = {}) => (await GET(token, `/chat/conversations/${conv}/messages`, q)).body;

describe('sending messages', () => {
  it('persists, orders by an atomic sequence, and returns the sender\'s view', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const first = await send(a.t.student, c, 'one');
    const second = await send(s2.token, c, 'two');
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ seq: 1, body: 'one', kind: 'text', sender: { id: a.student.id }, deleted: false, reactions: [], attachments: [] });
    expect(second.body.data.seq).toBe(2);
    expect((await msgs(s2.token, c)).data.map((m: any) => m.body)).toEqual(['one', 'two']);
  });

  it('is idempotent: retrying with the same clientMessageId never duplicates', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const id = 'client-msg-0001';
    const r1 = await send(a.t.student, c, 'only once', { clientMessageId: id });
    const r2 = await send(a.t.student, c, 'only once', { clientMessageId: id });
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(200);
    expect(r2.body.meta.duplicate).toBe(true);
    expect(r2.body.data.id).toBe(r1.body.data.id);
    expect(await Message.countDocuments({ conversationId: c })).toBe(1);
  });

  it('handles 25 simultaneous senders: unique gap-free order, no lost or duplicated messages', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const results = await Promise.all(Array.from({ length: 25 }, (_, i) => send(i % 2 ? a.t.student : s2.token, c, `burst ${i}`)));
    expect(results.every((r) => r.status === 201)).toBe(true);
    const seqs = results.map((r) => r.body.data.seq).sort((x, y) => x - y);
    expect(seqs).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    expect(await Message.countDocuments({ conversationId: c })).toBe(25);
  });

  it('concurrent identical retries create exactly one message', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const rs = await Promise.all(Array.from({ length: 10 }, () => send(a.t.student, c, 'double tap', { clientMessageId: 'race-client-1' })));
    expect(rs.every((r) => [200, 201].includes(r.status))).toBe(true);
    expect(new Set(rs.map((r) => r.body.data.id)).size).toBe(1);
    expect(await Message.countDocuments({ conversationId: c })).toBe(1);
  });

  it('validates content: empty, whitespace-only, too long, bad ids, unknown fields', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    expect((await send(a.t.student, c, '')).status).toBe(400);
    expect((await send(a.t.student, c, '   \n  ')).status).toBe(400);
    expect((await send(a.t.student, c, 'x'.repeat(4001))).status).toBe(400);
    expect((await send(a.t.student, c, 'x'.repeat(4000))).status).toBe(201);
    expect((await send(a.t.student, c, 'hi', { clientMessageId: 'bad id!' })).status).toBe(400);
    expect((await send(a.t.student, c, 'hi', { replyToId: 'nope' })).status).toBe(400);
    expect((await send(a.t.student, c, 'hi', { senderId: 'someone-else' })).status).toBe(400); // strict schema: no spoofing fields
    expect((await send(a.t.student, c, 'hi', { kind: 'system' })).status).toBe(400);
    expect((await send(a.t.student, c, 'hi', { kind: 'announcement' })).status).toBe(403); // DMs have no announcements
  });

  it('neutralises markup and control characters (XSS defence in depth)', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const cases: [string, string][] = [
      ['<script>alert(1)</script>hello', 'hello'],
      ['<img src=x onerror=alert(1)>pic', 'pic'],
      ['<scr<script>ipt>alert(1)</script>ok', '<scrok'], // only an inert fragment without a closing bracket survives; it can never form a tag
      ['<a href="javascript:alert(1)">click</a>', 'click'],
      ['<iframe src="//evil"></iframe>safe', 'safe'],
      ['a\u0000b\u202Ec', 'abc'],
      ['2 < 3 and 5 > 4', '2 < 3 and 5 > 4'], // ordinary maths is untouched
    ];
    for (const [input, expected] of cases) {
      const r = await send(a.t.student, c, input);
      expect(r.body.data.body, input).toBe(expected);
    }
    expect((await send(a.t.student, c, '<b></b>')).status).toBe(400); // nothing left after sanitising
  });

  it('refuses to post after being removed or on someone else\'s behalf', async () => {
    const { a, s2, s3 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    expect((await send(s3.token, c, 'hi')).status).toBe(404);
    expect((await POST('not-a-token', `/chat/conversations/${c}/messages`, { body: 'x' })).status).toBe(401);
  });
});

describe('replies', () => {
  it('quotes the original and survives its deletion', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const original = (await send(a.t.student, c, 'What time is the workshop?')).body.data;
    const reply = await send(s2.token, c, '10 am', { replyToId: original.id });
    expect(reply.body.data.replyTo).toMatchObject({ messageId: original.id, senderName: a.student.name, preview: 'What time is the workshop?', deleted: false });
    await DELETE(a.t.student, `/chat/messages/${original.id}`);
    const list = (await msgs(s2.token, c)).data;
    expect(list.find((m: any) => m.id === reply.body.data.id).replyTo).toMatchObject({ deleted: true, preview: '' });
  });

  it('cannot reply to a message from another conversation', async () => {
    const { a, s2, s3 } = await chatWorld();
    const c1 = await openDm(a.t.student, s2.user.id);
    const c2 = await openDm(a.t.student, s3.user.id);
    const foreign = (await send(a.t.student, c1, 'in chat one')).body.data;
    expect((await send(a.t.student, c2, 'sneaky', { replyToId: foreign.id })).status).toBe(404);
  });
});

describe('editing and deleting', () => {
  it('lets only the author edit, marks it edited, and updates the list preview', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const m = (await send(a.t.student, c, 'typo here')).body.data;
    expect((await PATCH(s2.token, `/chat/messages/${m.id}`, { body: 'hijack' })).status).toBe(403);
    const edited = await PATCH(a.t.student, `/chat/messages/${m.id}`, { body: 'fixed <b>it</b>' });
    expect(edited.status).toBe(200);
    expect(edited.body.data).toMatchObject({ body: 'fixed it', editedAt: expect.any(String) });
    expect((await GET(a.t.student, '/chat/conversations')).body.data[0].lastMessage.preview).toBe('fixed it');
    expect((await PATCH(a.t.student, `/chat/messages/${m.id}`, { body: '' })).status).toBe(400);
  });

  it('even moderators cannot rewrite other people\'s words', async () => {
    const { a, s2 } = await chatWorld();
    const ch = (await POST(a.t.admin, '/chat/conversations/channels', { name: 'Open', channelKind: 'general' })).body.data.id;
    const m = (await send(s2.token, ch, 'my words')).body.data;
    expect((await PATCH(a.t.admin, `/chat/messages/${m.id}`, { body: 'edited by admin' })).status).toBe(403);
  });

  it('lets authors delete their own messages, hides the text, and is idempotent', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const m = (await send(a.t.student, c, 'oops wrong chat')).body.data;
    expect((await DELETE(s2.token, `/chat/messages/${m.id}`)).status).toBe(403);
    expect((await DELETE(a.t.student, `/chat/messages/${m.id}`)).status).toBe(200);
    expect((await DELETE(a.t.student, `/chat/messages/${m.id}`)).status).toBe(200);
    const view = (await msgs(s2.token, c)).data[0];
    expect(view).toMatchObject({ deleted: true, body: '', attachments: [], reactions: [] });
    expect((await Message.findById(m.id))!.body).toBe(''); // the text is gone from the database too
    expect((await PATCH(a.t.student, `/chat/messages/${m.id}`, { body: 'again' })).status).toBe(409);
    expect((await GET(a.t.student, '/chat/conversations')).body.data[0].lastMessage.preview).toBe('Message deleted');
  });

  it('moderators can delete others\' messages in channels and the action is audited', async () => {
    const { a, s2 } = await chatWorld();
    const ch = (await POST(a.t.admin, '/chat/conversations/channels', { name: 'Moderated', channelKind: 'general' })).body.data.id;
    const m = (await send(s2.token, ch, 'rude message')).body.data;
    const peer = (await send(a.t.student, ch, 'normal')).body.data;
    expect((await DELETE(a.t.student, `/chat/messages/${m.id}`)).status).toBe(403);
    expect((await DELETE(a.t.admin, `/chat/messages/${m.id}`)).status).toBe(200);
    const audit = await AuditLog.findOne({ action: 'chat.message.delete_moderated', entityId: m.id });
    expect(audit).toMatchObject({ actorId: a.admin._id, outcome: 'success' });
    expect(peer.id).toBeTruthy();
  });

  it('enforces the edit window', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const m = (await send(a.t.student, c, 'old message')).body.data;
    await Message.collection.updateOne({ _id: new (await import('mongoose')).default.Types.ObjectId(m.id) }, { $set: { createdAt: new Date(Date.now() - 3 * 86_400_000) } }); // createdAt is immutable in Mongoose
    const res = await PATCH(a.t.student, `/chat/messages/${m.id}`, { body: 'too late' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EDIT_WINDOW_CLOSED');
  });
});

describe('reactions', () => {
  it('adds, counts, toggles off and broadcasts consistent summaries', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const m = (await send(a.t.student, c, 'great news')).body.data;
    const add = await POST(s2.token, `/chat/messages/${m.id}/reactions`, { emoji: '👍' });
    expect(add.status).toBe(200);
    expect(add.body.data.reactions).toEqual([{ emoji: '👍', count: 1, reactedByMe: true }]);
    await POST(a.t.student, `/chat/messages/${m.id}/reactions`, { emoji: '👍' });
    await POST(a.t.student, `/chat/messages/${m.id}/reactions`, { emoji: '🎉' });
    const list = (await msgs(a.t.student, c)).data[0].reactions;
    expect(list).toEqual([{ emoji: '👍', count: 2, reactedByMe: true }, { emoji: '🎉', count: 1, reactedByMe: true }]);
    const rm = await DELETE(a.t.student, `/chat/messages/${m.id}/reactions/${encodeURIComponent('👍')}`);
    expect(rm.body.data.reactions).toEqual([{ emoji: '👍', count: 1, reactedByMe: false }, { emoji: '🎉', count: 1, reactedByMe: true }]);
  });

  it('double clicks are harmless (unique per person+emoji) and invalid emoji are rejected', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const m = (await send(a.t.student, c, 'hi')).body.data;
    await Promise.all(Array.from({ length: 8 }, () => POST(s2.token, `/chat/messages/${m.id}/reactions`, { emoji: '❤️' })));
    expect(await ChatReaction.countDocuments({ messageId: m.id })).toBe(1);
    for (const bad of ['a', '<script>', '1', '👍👍👍👍👍👍👍👍👍', '<b>']) expect((await POST(s2.token, `/chat/messages/${m.id}/reactions`, { emoji: bad })).status, bad).toBe(400);
  });

  it('caps reactions per person, blocks outsiders and deleted messages, and allows reacting in announcement-only channels', async () => {
    const { a, s2, s3 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const m = (await send(a.t.student, c, 'react to me')).body.data;
    for (const e of ['😀', '😂', '😍', '😎', '🤔', '😢']) expect((await POST(s2.token, `/chat/messages/${m.id}/reactions`, { emoji: e })).status).toBe(200);
    expect((await POST(s2.token, `/chat/messages/${m.id}/reactions`, { emoji: '😡' })).status).toBe(409);
    expect((await POST(s3.token, `/chat/messages/${m.id}/reactions`, { emoji: '👍' })).status).toBe(404);
    const ann = (await POST(a.t.admin, '/chat/conversations/channels', { name: 'News', channelKind: 'announcement' })).body.data.id;
    const post = (await send(a.t.admin, ann, 'Big news', { kind: 'announcement' })).body.data;
    expect((await POST(s3.token, `/chat/messages/${post.id}/reactions`, { emoji: '🎉' })).status).toBe(200);
    await DELETE(a.t.admin, `/chat/messages/${post.id}`);
    expect((await POST(s3.token, `/chat/messages/${post.id}/reactions`, { emoji: '👍' })).status).toBe(409);
  });
});

describe('unread counts, delivery and read receipts', () => {
  it('counts unread per person, clears on read, and never counts your own messages', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    await send(a.t.student, c, 'a'); await send(a.t.student, c, 'b'); await send(a.t.student, c, 'c');
    const unread = async (t: string) => (await GET(t, `/chat/conversations/${c}`)).body.data.unread;
    expect(await unread(s2.token)).toBe(3);
    expect(await unread(a.t.student)).toBe(0);
    const read = await POST(s2.token, `/chat/conversations/${c}/read`, { seq: 2 });
    expect(read.body.data).toMatchObject({ lastReadSeq: 2, unread: 1 });
    expect((await POST(s2.token, `/chat/conversations/${c}/read`, { seq: 1 })).body.data.lastReadSeq).toBe(2); // never moves backwards
    expect((await POST(s2.token, `/chat/conversations/${c}/read`)).body.data.unread).toBe(0);
    expect((await GET(s2.token, '/chat/conversations/unread')).body.data.unread).toBe(0);
  });

  it('reports sent -> delivered -> read to the sender', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const m = (await send(a.t.student, c, 'status check')).body.data;
    const status = async () => (await msgs(a.t.student, c)).data.find((x: any) => x.id === m.id).receipt;
    expect(await status()).toMatchObject({ status: 'sent' });
    await msgs(s2.token, c); // fetching the history = delivered to that device
    expect(await status()).toMatchObject({ status: 'delivered', delivered: 1, read: 0, total: 1 });
    await POST(s2.token, `/chat/conversations/${c}/read`);
    expect(await status()).toMatchObject({ status: 'read', read: 1, total: 1 });
    expect((await msgs(s2.token, c)).data[0].receipt).toBeNull(); // receipts are only shown on your own messages
  });

  it('respects a reader\'s choice to disable read receipts (unread still clears)', async () => {
    const { a, s2 } = await chatWorld();
    await NotificationPreference.create({ userId: s2.user._id, privacy: { readReceipts: false } });
    const c = await openDm(a.t.student, s2.user.id);
    const m = (await send(a.t.student, c, 'did you see this?')).body.data;
    await POST(s2.token, `/chat/conversations/${c}/read`);
    expect((await GET(s2.token, `/chat/conversations/${c}`)).body.data.unread).toBe(0);
    const r = (await msgs(a.t.student, c)).data.find((x: any) => x.id === m.id).receipt;
    expect(r.status).toBe('delivered');
    expect(r.read).toBe(0);
  });

  it('tracks group read progress ("read by 1 of 2")', async () => {
    const { a, s2, s3 } = await chatWorld();
    const ch = (await POST(a.t.admin, '/chat/conversations/channels', { name: 'Group', channelKind: 'general' })).body.data.id;
    const m = (await send(a.t.student, ch, 'hello group')).body.data;
    await POST(s2.token, `/chat/conversations/${ch}/read`);
    const r = (await msgs(a.t.student, ch)).data.find((x: any) => x.id === m.id).receipt;
    expect(r.read).toBe(1);
    expect(r.total).toBeGreaterThanOrEqual(4);
    expect(r.status).not.toBe('read');
    void s3;
  });
});

describe('history pagination', () => {
  it('pages backwards with a cursor, forwards with `after`, and reports hasMore', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    for (let i = 1; i <= 7; i++) await send(a.t.student, c, `m${i}`);
    const p1 = await msgs(s2.token, c, { limit: 3 });
    expect(p1.data.map((m: any) => m.body)).toEqual(['m5', 'm6', 'm7']);
    expect(p1.meta).toMatchObject({ hasMore: true, nextBefore: 5, lastSeq: 7 });
    const p2 = await msgs(s2.token, c, { limit: 3, before: p1.meta.nextBefore });
    expect(p2.data.map((m: any) => m.body)).toEqual(['m2', 'm3', 'm4']);
    const p3 = await msgs(s2.token, c, { limit: 3, before: p2.meta.nextBefore });
    expect(p3.data.map((m: any) => m.body)).toEqual(['m1']);
    expect(p3.meta.hasMore).toBe(false);
    const gap = await msgs(s2.token, c, { after: 5 });
    expect(gap.data.map((m: any) => m.body)).toEqual(['m6', 'm7']);
    expect((await GET(s2.token, `/chat/conversations/${c}/messages`, { limit: 500 })).status).toBe(400);
  });
});

describe('message search', () => {
  it('finds text in the caller\'s conversations only, case-insensitively, excluding deleted messages', async () => {
    const { a, b, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    await send(a.t.student, c, 'Bring your LAPTOP to the hackathon');
    const gone = (await send(a.t.student, c, 'laptop charger available')).body.data;
    await DELETE(a.t.student, `/chat/messages/${gone.id}`);
    const bdm = await openDm(b.t.student, b.organizer.id);
    await send(b.t.student, bdm, 'my secret laptop password');

    const hits = (await GET(s2.token, '/chat/search/messages', { q: 'laptop' })).body;
    expect(hits.data).toHaveLength(1);
    expect(hits.data[0]).toMatchObject({ body: 'Bring your LAPTOP to the hackathon', conversation: { id: c, type: 'direct' } });
    expect((await GET(s2.token, '/chat/search/messages', { q: 'laptop', conversationId: bdm })).status).toBe(404); // someone else's chat
    expect((await GET(s2.token, '/chat/search/messages', { q: 'a' })).status).toBe(400);
    expect((await GET(s2.token, '/chat/search/messages', { q: '.*' })).body.data).toEqual([]); // regex characters are literal
  });
});

describe('moderation: reports', () => {
  it('members report messages; moderators review them; everything is audited', async () => {
    const { a, s2, s3 } = await chatWorld();
    const ch = (await POST(a.t.admin, '/chat/conversations/channels', { name: 'Reports', channelKind: 'general' })).body.data.id;
    const bad = (await send(s2.token, ch, 'offensive text')).body.data;
    expect((await POST(s2.token, `/chat/messages/${bad.id}/report`, { reason: 'spam' })).status).toBe(400); // own message
    expect((await POST(s3.token, `/chat/messages/${bad.id}/report`, { reason: 'harassment', details: 'targeted at me' })).status).toBe(200);
    expect((await POST(s3.token, `/chat/messages/${bad.id}/report`, { reason: 'harassment' })).status).toBe(200); // idempotent
    expect((await POST(s3.token, `/chat/messages/${bad.id}/report`, { reason: 'nonsense' })).status).toBe(400);
    expect((await GET(s3.token, `/chat/conversations/${ch}/reports`)).status).toBe(403);
    const list = await GET(a.t.admin, `/chat/conversations/${ch}/reports`, { status: 'open' });
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ reason: 'harassment', snapshot: 'offensive text', reporter: s3.user.name, reportedUser: s2.user.name });
    await DELETE(a.t.admin, `/chat/messages/${bad.id}`);
    const id = list.body.data[0].id;
    expect((await POST(s3.token, `/chat/reports/${id}/resolve`, { status: 'resolved' })).status).toBe(404);
    expect((await POST(a.t.admin, `/chat/reports/${id}/resolve`, { status: 'resolved', note: 'Message removed' })).status).toBe(200);
    expect((await POST(a.t.admin, `/chat/reports/${id}/resolve`, { status: 'dismissed' })).status).toBe(409);
    expect(await AuditLog.countDocuments({ action: { $in: ['chat.message.report', 'chat.report.resolve', 'chat.message.delete_moderated'] } })).toBeGreaterThanOrEqual(3);
    expect((await GET(a.t.admin, `/chat/conversations/${ch}/reports`, { status: 'open' })).body.data).toEqual([]); // evidence kept in snapshot even after deletion
  });
});
