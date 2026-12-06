import http from 'node:http';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../src/config/env';
import { User } from '../src/models';
import { closeRealtime, initRealtime } from '../src/realtime/realtime';
import { DELETE, GET, PATCH, POST, app, chatWorld, eventWithChat, makeStudent, makeTenant, openDm, registeredStudent, send } from './chat.helpers';

let server: http.Server;
let url: string;
const open: Socket[] = [];

beforeAll(async () => {
  server = http.createServer(app);
  initRealtime(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  open.forEach((s) => s.close());
  await new Promise((r) => setTimeout(r, 300)); // let presence timers settle before the database goes away
  await closeRealtime();
  await new Promise((r) => server.close(r));
});

const sock = (token?: string) => {
  const s = connect(url, { auth: token ? { token } : {}, transports: ['websocket'], reconnection: false, forceNew: true });
  open.push(s);
  return s;
};
/** Connects and waits until the server has put the socket into all of its conversation rooms. */
const ready = (s: Socket) => new Promise<Socket>((res, rej) => { s.on('connect_error', rej); s.once('chat:ready', () => setTimeout(() => res(s), 150)); });
const online = (token: string) => ready(sock(token));
const next = <T = any>(s: Socket, name: string, ms = 3000) => new Promise<T>((res, rej) => { const t = setTimeout(() => rej(new Error(`timeout waiting for ${name}`)), ms); s.once(name, (p) => { clearTimeout(t); res(p); }); });
const silent = (s: Socket, name: string, ms = 500) => new Promise<boolean>((res) => { let got = false; const h = () => { got = true; }; s.on(name, h); setTimeout(() => { s.off(name, h); res(!got); }, ms); });
const emit = <T = any>(s: Socket, name: string, ...args: unknown[]) => new Promise<T>((res) => s.emit(name, ...args, res));

describe('authentication', () => {
  it('rejects missing, malformed, expired and revoked tokens', async () => {
    const { a } = await chatWorld();
    await expect(ready(sock())).rejects.toThrow('UNAUTHORIZED');
    await expect(ready(sock('not.a.jwt'))).rejects.toThrow('UNAUTHORIZED');
    const expired = jwt.sign({ sub: a.student.id, tv: 0 }, env.jwtAccessSecret, { algorithm: 'HS256', expiresIn: -10, issuer: 'campusx', audience: 'campusx-api' });
    await expect(ready(sock(expired))).rejects.toThrow('UNAUTHORIZED');
    const revoked = jwt.sign({ sub: a.student.id, tv: 99 }, env.jwtAccessSecret, { algorithm: 'HS256', expiresIn: 60, issuer: 'campusx', audience: 'campusx-api' });
    await expect(ready(sock(revoked))).rejects.toThrow('UNAUTHORIZED');
  });

  it('disconnects a live socket when its access token expires', async () => {
    const { a } = await chatWorld();
    const short = jwt.sign({ sub: a.student.id, tv: 0 }, env.jwtAccessSecret, { algorithm: 'HS256', expiresIn: 2, issuer: 'campusx', audience: 'campusx-api' });
    const s = await ready(sock(short));
    await new Promise<void>((res, rej) => { const t = setTimeout(() => rej(new Error('still connected')), 5000); s.on('disconnect', () => { clearTimeout(t); res(); }); });
    expect(s.connected).toBe(false);
  });
});

describe('message delivery', () => {
  it('pushes messages to every open tab of both participants, and to nobody else', async () => {
    const { a, b, s2, s3 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const sender1 = await online(a.t.student), sender2 = await online(a.t.student);
    const peer = await online(s2.token);
    const sameCollegeOutsider = await online(s3.token);
    const otherCollege = await online(b.t.student);
    const waits = [next(sender1, 'message:new'), next(sender2, 'message:new'), next(peer, 'message:new')];
    const quiet = [silent(sameCollegeOutsider, 'message:new'), silent(otherCollege, 'message:new')];
    await send(a.t.student, c, 'live hello');
    const [m1, m2, m3] = await Promise.all(waits);
    for (const m of [m1, m2, m3]) expect(m).toMatchObject({ conversationId: c, body: 'live hello', seq: 1, sender: { id: a.student.id } });
    expect((await Promise.all(quiet)).every(Boolean)).toBe(true);
    expect(JSON.stringify(m3)).not.toMatch(/email|passwordHash|storageKey/);
  });

  it('delivers to people added later, and offline people read it from the database on return', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    await send(a.t.student, c, 'sent while you were offline'); // s2 has no socket at all
    const back = await online(s2.token);                       // reconnect: rooms are rebuilt from the database
    const pending = next(back, 'message:new');
    await send(a.t.student, c, 'second');
    expect((await pending).body).toBe('second');
    const history = (await GET(s2.token, `/chat/conversations/${c}/messages`)).body.data;
    expect(history.map((m: any) => m.body)).toEqual(['sent while you were offline', 'second']);
  });

  it('puts newly invited channel members into the room immediately', async () => {
    const { a, s2 } = await chatWorld();
    const ch = (await POST(a.t.admin, '/chat/conversations/channels', { name: 'Late', channelKind: 'custom' })).body.data.id;
    const member = await online(s2.token);
    const added = next(member, 'conversation:update');
    await POST(a.t.admin, `/chat/conversations/${ch}/participants`, { userIds: [s2.user.id] });
    expect(await added).toMatchObject({ conversationId: ch, reason: 'added' });
    const msg = next(member, 'message:new');
    await send(a.t.admin, ch, 'welcome aboard');
    expect((await msg).body).toBe('welcome aboard');
  });

  it('broadcasts edits, deletions and reactions', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const peer = await online(s2.token);
    const m = (await send(a.t.student, c, 'draft')).body.data;
    const edited = next(peer, 'message:updated');
    await PATCH(a.t.student, `/chat/messages/${m.id}`, { body: 'final' });
    expect(await edited).toMatchObject({ id: m.id, body: 'final', editedAt: expect.any(String) });
    const reacted = next(peer, 'reaction:update');
    await POST(a.t.student, `/chat/messages/${m.id}/reactions`, { emoji: '🔥' });
    expect(await reacted).toMatchObject({ messageId: m.id, emoji: '🔥', action: 'add', userId: a.student.id, reactions: [{ emoji: '🔥', count: 1 }] });
    const gone = next(peer, 'message:deleted');
    await DELETE(a.t.student, `/chat/messages/${m.id}`);
    expect(await gone).toMatchObject({ id: m.id, conversationId: c });
  });

  it('pushes notifications live to the recipient\'s own sockets only', async () => {
    const { a, s2, s3 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const mine = await online(s2.token), other = await online(s3.token);
    const note = next(mine, 'notification:new');
    const quiet = silent(other, 'notification:new');
    await send(a.t.student, c, 'ping');
    expect(await note).toMatchObject({ category: 'chat', type: 'chat_message', title: a.student.name, link: `/app/messages/${c}` });
    expect(await quiet).toBe(true);
  });
});

describe('room authorization', () => {
  it('chat:join succeeds for members and says NOT_FOUND for everything else', async () => {
    const { a, b, s2, s3 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const member = await online(a.t.student);
    expect(await emit(member, 'chat:join', c)).toEqual({ ok: true });
    const intruder = await online(s3.token);
    expect(await emit(intruder, 'chat:join', c)).toEqual({ ok: false, error: 'NOT_FOUND' });
    const foreign = await online(b.t.admin);
    expect(await emit(foreign, 'chat:join', c)).toEqual({ ok: false, error: 'NOT_FOUND' });
    for (const bad of ['nonsense', 42, null, { $ne: 1 }, '']) expect(await emit(member, 'chat:join', bad)).toEqual({ ok: false, error: 'NOT_FOUND' });
    // a rejected join leaves the intruder deaf
    const deaf = silent(intruder, 'message:new');
    await send(a.t.student, c, 'private');
    expect(await deaf).toBe(true);
  });

  it('cannot join another college\'s channel or event chat', async () => {
    const { a, b } = await chatWorld();
    const ch = (await POST(a.t.admin, '/chat/conversations/channels', { name: 'Internal', channelKind: 'general' })).body.data.id;
    const { convId } = await eventWithChat(a);
    const foreignAdmin = await online(b.t.admin);
    expect(await emit(foreignAdmin, 'chat:join', ch)).toEqual({ ok: false, error: 'NOT_FOUND' });
    expect(await emit(foreignAdmin, 'chat:join', convId)).toEqual({ ok: false, error: 'NOT_FOUND' });
    const stranger = await online((await makeStudent(a.college._id)).token);
    expect(await emit(stranger, 'chat:join', convId)).toEqual({ ok: false, error: 'NOT_FOUND' }); // same college, but not registered
  });

  it('cuts off a removed member immediately (live socket, no further messages)', async () => {
    const { a, s2 } = await chatWorld();
    const ch = (await POST(a.t.admin, '/chat/conversations/channels', { name: 'Team', channelKind: 'custom', memberIds: [s2.user.id] })).body.data.id;
    const member = await online(s2.token);
    const first = next(member, 'message:new');
    await send(a.t.admin, ch, 'before removal');
    await first;
    const removed = next(member, 'conversation:removed');
    await DELETE(a.t.admin, `/chat/conversations/${ch}/participants/${s2.user.id}`);
    expect(await removed).toMatchObject({ conversationId: ch, reason: 'removed' });
    const deaf = silent(member, 'message:new');
    await send(a.t.admin, ch, 'after removal');
    expect(await deaf).toBe(true);
    expect(await emit(member, 'chat:join', ch)).toEqual({ ok: false, error: 'NOT_FOUND' });
  });

  it('cuts off a participant whose registration is cancelled, and everyone when the event is cancelled', async () => {
    const t = await makeTenant();
    const { ev, convId } = await eventWithChat(t);
    const leaver = await registeredStudent(ev, t.college._id), stayer = await registeredStudent(ev, t.college._id);
    await POST(leaver.token, `/chat/events/${ev.id}/conversation`); await POST(stayer.token, `/chat/events/${ev.id}/conversation`);
    const leaverSock = await online(leaver.token), stayerSock = await online(stayer.token), organizer = await online(t.t.organizer);
    const reg = (await GET(leaver.token, '/registrations/mine')).body.data[0];
    const gone = next(leaverSock, 'conversation:removed');
    await POST(leaver.token, `/registrations/${reg.id}/cancel`);
    expect(await gone).toMatchObject({ conversationId: convId, reason: 'access_ended' });
    const leaverDeaf = silent(leaverSock, 'message:new');
    const stayerHears = next(stayerSock, 'message:new');
    await send(t.t.organizer, convId, 'update');
    expect(await leaverDeaf).toBe(true);
    expect((await stayerHears).body).toBe('update');

    const stayerGone = next(stayerSock, 'conversation:removed');
    await POST(t.t.admin, `/events/${ev.id}/transition`, { action: 'cancel', note: 'weather' });
    expect(await stayerGone).toMatchObject({ conversationId: convId });
    const orgStillIn = emit(organizer, 'chat:join', convId);
    expect(await orgStillIn).toEqual({ ok: true }); // managers keep read access
  });
});

describe('typing indicators', () => {
  it('relays typing to the other members only, with the typist\'s name', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const typist = await online(a.t.student), peer = await online(s2.token);
    const heard = next(peer, 'typing');
    const echo = silent(typist, 'typing');
    typist.emit('typing:start', { conversationId: c });
    expect(await heard).toEqual({ conversationId: c, userId: a.student.id, name: a.student.name, isTyping: true });
    expect(await echo).toBe(true);
    const stopped = next(peer, 'typing');
    typist.emit('typing:stop', { conversationId: c });
    expect((await stopped).isTyping).toBe(false);
  });

  it('ignores typing from sockets that are not in the room, and malformed payloads', async () => {
    const { a, s2, s3 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const peer = await online(s2.token), intruder = await online(s3.token);
    const quiet = silent(peer, 'typing', 600);
    intruder.emit('typing:start', { conversationId: c });
    intruder.emit('typing:start', null); intruder.emit('typing:start', { conversationId: { $gt: '' } }); intruder.emit('typing:start', 'x');
    expect(await quiet).toBe(true);
  });

  it('rate-limits a typing flood', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const typist = await online(a.t.student), peer = await online(s2.token);
    let count = 0; peer.on('typing', () => { count++; });
    for (let i = 0; i < 60; i++) typist.emit('typing:start', { conversationId: c });
    await new Promise((r) => setTimeout(r, 700));
    expect(count).toBe(12);
  });
});

describe('delivery and read receipts', () => {
  it('delivery acknowledgements reach the sender; bad or foreign acks are refused', async () => {
    const { a, s2, s3 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const sender = await online(a.t.student), peer = await online(s2.token), intruder = await online(s3.token);
    await send(a.t.student, c, 'one');
    const ack = next(sender, 'receipt:update');
    expect(await emit(peer, 'message:delivered', { conversationId: c, seq: 1 })).toEqual({ ok: true });
    expect(await ack).toEqual({ conversationId: c, userId: s2.user.id, kind: 'delivered', seq: 1 });
    expect(await emit(peer, 'message:delivered', { conversationId: c, seq: -5 })).toMatchObject({ ok: false, error: 'BAD_REQUEST' });
    expect(await emit(peer, 'message:delivered', { conversationId: c, seq: 'x' })).toMatchObject({ ok: false });
    expect(await emit(intruder, 'message:delivered', { conversationId: c, seq: 1 })).toMatchObject({ ok: false, error: 'NOT_FOUND' });
    // acknowledging a sequence number that does not exist is clamped, never trusted
    await emit(peer, 'message:delivered', { conversationId: c, seq: 999 });
    const view = (await GET(a.t.student, `/chat/conversations/${c}/messages`)).body.data[0];
    expect(view.receipt.status).toBe('delivered');
  });

  it('read receipts update the sender live, and sync the reader\'s other tabs', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    const sender = await online(a.t.student), readerTab1 = await online(s2.token), readerTab2 = await online(s2.token);
    await send(a.t.student, c, 'did you read this?');
    const seen = next(sender, 'receipt:update');
    const tab2 = next(readerTab2, 'conversation:read');
    await POST(s2.token, `/chat/conversations/${c}/read`);
    expect(await seen).toMatchObject({ conversationId: c, userId: s2.user.id, kind: 'read', seq: 1 });
    expect(await tab2).toMatchObject({ conversationId: c, seq: 1 });
    void readerTab1;
  });

  it('a reader with receipts disabled does not announce reads', async () => {
    const { a, s2 } = await chatWorld();
    await PATCH(s2.token, '/notifications/preferences', { privacy: { readReceipts: false } });
    const c = await openDm(a.t.student, s2.user.id);
    const sender = await online(a.t.student);
    await send(a.t.student, c, 'hello');
    const quiet = silent(sender, 'receipt:update');
    await POST(s2.token, `/chat/conversations/${c}/read`);
    expect(await quiet).toBe(true);
  });
});

describe('presence', () => {
  it('announces online/offline to people who share a conversation, with last-seen', async () => {
    const { a, s2, s3 } = await chatWorld();
    await openDm(a.t.student, s2.user.id);
    const watcher = await online(a.t.student);
    const stranger = await online(s3.token);
    const cameOnline = next(watcher, 'presence:update');
    const quiet = silent(stranger, 'presence:update', 700);
    const peer = await online(s2.token);
    expect(await cameOnline).toMatchObject({ userId: s2.user.id, online: true, lastSeenAt: null });
    expect(await quiet).toBe(true);
    expect((await GET(a.t.student, '/chat/presence', { userIds: s2.user.id })).body.data[s2.user.id]).toMatchObject({ online: true });
    const wentOffline = next(watcher, 'presence:update');
    peer.close();
    expect(await wentOffline).toMatchObject({ userId: s2.user.id, online: false, lastSeenAt: expect.any(String) });
    expect((await User.findById(s2.user._id))!.lastSeenAt).toBeTruthy();
    expect((await GET(a.t.student, '/chat/presence', { userIds: s2.user.id })).body.data[s2.user.id]).toMatchObject({ online: false, lastSeenAt: expect.any(String) });
  });

  it('stays online while any tab is open', async () => {
    const { a, s2 } = await chatWorld();
    await openDm(a.t.student, s2.user.id);
    const tab1 = await online(s2.token), tab2 = await online(s2.token);
    const watcher = await online(a.t.student);
    const quiet = silent(watcher, 'presence:update', 600);
    tab1.close();
    expect(await quiet).toBe(true);
    expect((await GET(a.t.student, '/chat/presence', { userIds: s2.user.id })).body.data[s2.user.id].online).toBe(true);
    void tab2;
  });

  it('hides presence from everybody when the user turns it off, and never reveals strangers', async () => {
    const { a, s2, s3 } = await chatWorld();
    await openDm(a.t.student, s2.user.id);
    await PATCH(s2.token, '/notifications/preferences', { privacy: { showOnlineStatus: false } });
    const watcher = await online(a.t.student);
    const quiet = silent(watcher, 'presence:update', 700);
    const hidden = await online(s2.token);
    expect(await quiet).toBe(true);
    expect((await GET(a.t.student, '/chat/presence', { userIds: s2.user.id })).body.data[s2.user.id]).toEqual({ online: false, lastSeenAt: null });
    expect((await GET(a.t.student, '/chat/presence', { userIds: s3.user.id })).body.data).toEqual({}); // no shared conversation: not even listed
    expect((await GET(a.t.student, '/chat/presence', { userIds: 'bad' })).status).toBe(400);
    void hidden;
  });
});

describe('reconnecting', () => {
  it('chat:sync rebuilds rooms after a reconnect and drops access that ended while offline', async () => {
    const { a, s2 } = await chatWorld();
    const ch = (await POST(a.t.admin, '/chat/conversations/channels', { name: 'Sync', channelKind: 'custom', memberIds: [s2.user.id] })).body.data.id;
    const dm = await openDm(a.t.student, s2.user.id);
    const s = await online(s2.token);
    const synced = await emit(s, 'chat:sync');
    expect(synced.ok).toBe(true);
    expect(synced.conversationIds).toEqual(expect.arrayContaining([ch, dm]));
    await DELETE(a.t.admin, `/chat/conversations/${ch}/participants/${s2.user.id}`);
    const again = await emit(s, 'chat:sync');
    expect(again.conversationIds).not.toContain(ch);
    expect(again.conversationIds).toContain(dm);
  });
});
