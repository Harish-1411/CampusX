import { describe, expect, it } from 'vitest';
import { Notification } from '../src/models';
import { backfillNotificationCategories, notify, sendDigests } from '../src/modules/notifications/notify';
import { outbox } from '../src/utils/mailer';
import { DELETE, GET, PATCH, POST, chatWorld, eventWithChat, makeEvent, makeStudent, makeTenant, openDm, registerFor, registeredStudent, send } from './chat.helpers';

const list = async (token: string, q: Record<string, unknown> = {}) => (await GET(token, '/notifications', q)).body;

describe('notification preferences', () => {
  it('returns complete defaults for a new user', async () => {
    const { a } = await chatWorld();
    const res = await GET(a.t.student, '/notifications/preferences');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      categories: { chat: { enabled: true, email: false }, event: { enabled: true, email: true }, attendance: { enabled: true, email: true }, team: { enabled: true, email: true }, announcement: { enabled: true, email: true } },
      browser: { enabled: false, previews: true }, soundEnabled: true, emailFrequency: 'instant', chatDelivery: 'summary',
      privacy: { showOnlineStatus: true, showLastSeen: true, readReceipts: true },
    });
  });

  it('persists partial updates in MongoDB without wiping sibling settings', async () => {
    const { a } = await chatWorld();
    const r1 = await PATCH(a.t.student, '/notifications/preferences', { categories: { chat: { enabled: false } }, soundEnabled: false });
    expect(r1.status).toBe(200);
    const r2 = await PATCH(a.t.student, '/notifications/preferences', { categories: { team: { email: false } }, emailFrequency: 'daily_digest', browser: { enabled: true }, privacy: { readReceipts: false } });
    expect(r2.body.data).toMatchObject({
      categories: { chat: { enabled: false, email: false }, team: { enabled: true, email: false }, event: { enabled: true, email: true } },
      soundEnabled: false, emailFrequency: 'daily_digest', browser: { enabled: true, previews: true }, privacy: { readReceipts: false, showOnlineStatus: true },
    });
    expect((await GET(a.t.student, '/notifications/preferences')).body.data).toEqual(r2.body.data); // survives a fresh read
  });

  it('rejects invalid values and attempts to switch off mandatory system notifications', async () => {
    const { a } = await chatWorld();
    for (const bad of [{ emailFrequency: 'hourly' }, { soundEnabled: 'yes' }, { categories: { system: { enabled: false } } }, { categories: { chat: { enabled: 'no' } } }, { userId: 'x' }, { chatDelivery: 'all' }]) {
      expect((await PATCH(a.t.student, '/notifications/preferences', bad)).status, JSON.stringify(bad)).toBe(400);
    }
  });

  it('keeps each user\'s preferences private', async () => {
    const { a, s2 } = await chatWorld();
    await PATCH(a.t.student, '/notifications/preferences', { soundEnabled: false });
    expect((await GET(s2.token, '/notifications/preferences')).body.data.soundEnabled).toBe(true);
  });
});

describe('chat notifications', () => {
  it('notifies the recipient (not the sender), with a deep link', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    await send(a.t.student, c, 'Are you coming tonight?');
    const got = (await list(s2.token)).data;
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ type: 'chat_message', category: 'chat', title: a.student.name, message: 'Are you coming tonight?', link: `/app/messages/${c}`, count: 1, readAt: null });
    expect((await list(a.t.student)).data).toHaveLength(0);
  });

  it('folds unread messages of one conversation into a single notification', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    for (const t of ['one', 'two', 'three']) await send(a.t.student, c, t);
    const got = (await list(s2.token)).data;
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ count: 3, message: 'three' });
    await POST(s2.token, `/chat/conversations/${c}/read`); // reading the chat clears its notification
    expect((await list(s2.token, { unread: 'true' })).data).toHaveLength(0);
    await send(a.t.student, c, 'four');
    const fresh = (await list(s2.token, { unread: 'true' })).data;
    expect(fresh).toHaveLength(1);
    expect(fresh[0].count).toBe(1);
  });

  it('survives a burst of simultaneous messages with exactly one unread row', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    await Promise.all(Array.from({ length: 12 }, (_, i) => send(a.t.student, c, `burst ${i}`)));
    const rows = await Notification.find({ userId: s2.user._id, category: 'chat' });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.count).toBe(12);
  });

  it('"every message" mode creates one notification per message, never duplicates one', async () => {
    const { a, s2 } = await chatWorld();
    await PATCH(s2.token, '/notifications/preferences', { chatDelivery: 'every_message' });
    const c = await openDm(a.t.student, s2.user.id);
    await send(a.t.student, c, 'a'); await send(a.t.student, c, 'b');
    expect((await list(s2.token)).data).toHaveLength(2);
    await send(a.t.student, c, 'c', { clientMessageId: 'retry-key-0001' });
    await send(a.t.student, c, 'c', { clientMessageId: 'retry-key-0001' }); // client retry
    expect((await list(s2.token)).data).toHaveLength(3);
  });

  it('respects a switched-off chat category and muted conversations', async () => {
    const { a, s2, s3 } = await chatWorld();
    await PATCH(s2.token, '/notifications/preferences', { categories: { chat: { enabled: false } } });
    const c1 = await openDm(a.t.student, s2.user.id);
    await send(a.t.student, c1, 'silent please');
    expect((await list(s2.token)).data).toHaveLength(0);
    expect((await GET(s2.token, `/chat/conversations/${c1}`)).body.data.unread).toBe(1); // unread badge still works

    const c2 = await openDm(a.t.student, s3.user.id);
    await PATCH(s3.token, `/chat/conversations/${c2}/me`, { mute: 'forever' });
    await send(a.t.student, c2, 'muted chat');
    expect((await list(s3.token)).data).toHaveLength(0);
    await PATCH(s3.token, `/chat/conversations/${c2}/me`, { mute: 'off' });
    await send(a.t.student, c2, 'audible again');
    expect((await list(s3.token)).data).toHaveLength(1);
  });

  it('muted conversations do not add to the unread badge total', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    await PATCH(s2.token, `/chat/conversations/${c}/me`, { mute: '1h' });
    await send(a.t.student, c, 'x');
    expect((await GET(s2.token, '/chat/conversations/unread')).body.data.unread).toBe(0);
  });
});

describe('announcements', () => {
  it('event announcements notify every participant exactly once, and can be e-mailed', async () => {
    const t = await makeTenant();
    const { ev, convId } = await eventWithChat(t);
    const p1 = await registeredStudent(ev, t.college._id);
    const p2 = await registeredStudent(ev, t.college._id);
    await POST(p1.token, `/chat/events/${ev.id}/conversation`);
    await POST(p2.token, `/chat/events/${ev.id}/conversation`);
    await PATCH(p2.token, '/notifications/preferences', { categories: { announcement: { enabled: false } } });
    outbox.length = 0;
    const ann = await send(t.t.organizer, convId, 'Bring your ID card', { kind: 'announcement' });
    expect(ann.status).toBe(201);
    const got = (await list(p1.token, { category: 'announcement' })).data;
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ type: 'event_announcement', category: 'announcement', message: 'Bring your ID card' });
    expect((await list(p2.token, { category: 'announcement' })).data).toHaveLength(0); // opted out
    expect(outbox.some((m) => m.to === p1.user.email && m.text.includes('Bring your ID card'))).toBe(true);
    expect(outbox.some((m) => m.to === p2.user.email)).toBe(false);
  });

  it('college channel announcements reach the whole college and nobody else', async () => {
    const { a, b } = await chatWorld();
    const ch = (await POST(a.t.admin, '/chat/conversations/channels', { name: 'Notices', channelKind: 'announcement' })).body.data.id;
    await send(a.t.admin, ch, 'Holiday on Friday', { kind: 'announcement' });
    for (const tok of [a.t.student, a.t.organizer, a.t.judge]) expect((await list(tok, { category: 'announcement' })).data[0]).toMatchObject({ type: 'college_announcement', message: 'Holiday on Friday' });
    expect((await list(b.t.student)).data).toHaveLength(0);
    expect((await list(a.t.admin)).data).toHaveLength(0); // not the author
  });

  it('the same announcement can never be delivered twice to one user (permanent de-duplication)', async () => {
    const { a } = await chatWorld();
    const item = { userId: a.student._id, type: 'college_announcement' as const, title: 'T', message: 'M', dedupeKey: 'ann:fixed-1' };
    await notify([item]); await notify([item]); await notify([item, item]);
    expect(await Notification.countDocuments({ userId: a.student._id, dedupeKey: 'ann:fixed-1' })).toBe(1);
  });
});

describe('notification centre', () => {
  it('filters by category and read state, and reports unread counts per category', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    await send(a.t.student, c, 'hello');
    await notify([{ userId: s2.user._id, type: 'attendance_checkin', title: 'Checked in', message: 'ok' }, { userId: s2.user._id, type: 'team_invitation', title: 'Invite', message: 'join us' }]);
    const all = await list(s2.token);
    expect(all.meta.total).toBe(3);
    expect(all.summary).toMatchObject({ unread: 3, unread_chat: 1, unread_attendance: 1, unread_team: 1 });
    expect((await list(s2.token, { category: 'attendance' })).data.map((n: any) => n.title)).toEqual(['Checked in']);
    expect((await GET(s2.token, '/notifications', { category: 'bogus' })).status).toBe(400);
    const first = all.data[0];
    expect((await POST(s2.token, `/notifications/${first.id}/read`)).status).toBe(200);
    expect((await list(s2.token, { unread: 'true' })).data).toHaveLength(2);
  });

  it('"mark all read" works across everything or within one category', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    await send(a.t.student, c, 'hello');
    await notify([{ userId: s2.user._id, type: 'attendance_checkin', title: 'A', message: 'a' }]);
    expect((await POST(s2.token, '/notifications/read-all?category=chat')).body.data.updated).toBe(1);
    expect((await list(s2.token)).summary.unread).toBe(1);
    expect((await POST(s2.token, '/notifications/read-all')).body.data.updated).toBe(1);
    expect((await list(s2.token)).summary.unread).toBe(0);
  });

  it('paginates history newest first', async () => {
    const { a } = await chatWorld();
    await notify(Array.from({ length: 5 }, (_, i) => ({ userId: a.student._id, type: 'system' as const, title: `n${i}`, message: 'm' })));
    const p = await list(a.t.student, { limit: 2, page: 2 });
    expect(p.meta).toMatchObject({ total: 5, totalPages: 3, page: 2 });
    expect(p.data).toHaveLength(2);
  });

  it('never exposes or alters another user\'s notifications', async () => {
    const { a, s2 } = await chatWorld();
    await notify([{ userId: s2.user._id, type: 'system', title: 'private', message: 'x' }]);
    const id = (await list(s2.token)).data[0].id;
    expect((await POST(a.t.student, `/notifications/${id}/read`)).status).toBe(404);
    expect((await list(a.t.student)).data).toEqual([]);
    expect((await DELETE(a.t.student, `/notifications/${id}`)).status).toBe(404);
  });

  it('classifies existing Slice 4 notifications and keeps system notices mandatory', async () => {
    const t = await makeTenant();
    const ev = await makeEvent(t);
    const s = await registeredStudent(ev, t.college._id);
    expect((await list(s.token)).data[0]).toMatchObject({ type: 'registration_confirmed', category: 'event' });
    // a student who switched the event category off BEFORE registering gets no registration notice...
    const quiet = await makeStudent(t.college._id);
    await PATCH(quiet.token, '/notifications/preferences', { categories: { event: { enabled: false } } });
    expect((await registerFor(quiet.token, String(ev.id))).status).toBe(201);
    expect((await list(quiet.token)).data).toEqual([]);
    // ...but a mandatory system notice (registration removed by organizers) always arrives.
    const reg = (await GET(quiet.token, '/registrations/mine')).body.data[0];
    expect((await POST(t.t.organizer, `/events/${ev.id}/registrations/${reg.id}/remove`, { reason: 'Duplicate' })).status).toBe(200);
    expect((await list(quiet.token)).data.map((n: any) => n.type)).toEqual(['system']);
  });

  it('backfills categories on rows written before Slice 5', async () => {
    const { a } = await chatWorld();
    await Notification.collection.insertOne({ userId: a.student._id, type: 'attendance_checkin', title: 'old', message: 'old', readAt: null, createdAt: new Date(), updatedAt: new Date() });
    await backfillNotificationCategories();
    expect((await list(a.t.student, { category: 'attendance' })).data.map((n: any) => n.title)).toContain('old');
  });
});

describe('e-mail delivery preferences', () => {
  it('chat messages are not e-mailed by default, and are when the user opts in', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    outbox.length = 0;
    await send(a.t.student, c, 'no mail please');
    expect(outbox.filter((m) => m.to === s2.user.email)).toHaveLength(0);
    await PATCH(s2.token, '/notifications/preferences', { categories: { chat: { email: true } } });
    await POST(s2.token, `/chat/conversations/${c}/read`);
    await send(a.t.student, c, 'mail me this one');
    expect(outbox.some((m) => m.to === s2.user.email && m.text.includes('mail me this one'))).toBe(true);
  });

  it('daily-digest users get one summary e-mail instead of instant mail', async () => {
    const t = await makeTenant();
    const { ev, convId } = await eventWithChat(t);
    const p = await registeredStudent(ev, t.college._id);
    await POST(p.token, `/chat/events/${ev.id}/conversation`);
    await PATCH(p.token, '/notifications/preferences', { emailFrequency: 'daily_digest' });
    outbox.length = 0;
    await send(t.t.organizer, convId, 'First announcement', { kind: 'announcement' });
    await send(t.t.organizer, convId, 'Second announcement', { kind: 'announcement' });
    expect(outbox.filter((m) => m.to === p.user.email)).toHaveLength(0);
    expect(await Notification.countDocuments({ userId: p.user._id, emailStatus: 'pending' })).toBe(2);
    expect(await sendDigests()).toBe(0); // too soon: the oldest item is minutes old
    expect(await sendDigests(new Date(Date.now() + 21 * 3_600_000))).toBe(1);
    const digest = outbox.filter((m) => m.to === p.user.email);
    expect(digest).toHaveLength(1);
    expect(digest[0]!.subject).toContain('2 updates');
    expect(await Notification.countDocuments({ userId: p.user._id, emailStatus: 'pending' })).toBe(0);
    expect(await sendDigests(new Date(Date.now() + 48 * 3_600_000))).toBe(0); // nothing is sent twice
  });
});
