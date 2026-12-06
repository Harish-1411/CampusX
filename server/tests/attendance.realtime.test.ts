import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeRealtime, initRealtime } from '../src/realtime/realtime';
import { app, makeStudent, makeTenant, registerFor, scan, scenario, startEvent, tokenOf } from './attendance.helpers';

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
  await closeRealtime();
  await new Promise((r) => server.close(r));
});

const sock = (token?: string) => {
  const s = connect(url, { auth: token ? { token } : {}, transports: ['websocket'], reconnection: false, forceNew: true });
  open.push(s);
  return s;
};
const connected = (s: Socket) => new Promise<void>((res, rej) => { s.on('connect', () => res()); s.on('connect_error', (e) => rej(e)); });
const subscribe = (s: Socket, eventId: string) => new Promise<{ ok: boolean; error?: string }>((res) => s.emit('attendance:subscribe', eventId, res));
const next = <T = any>(s: Socket, name: string, ms = 3000) => new Promise<T>((res, rej) => { const t = setTimeout(() => rej(new Error(`timeout waiting for ${name}`)), ms); s.once(name, (p) => { clearTimeout(t); res(p); }); });
const silent = (s: Socket, name: string, ms = 600) => new Promise<boolean>((res) => { let got = false; s.once(name, () => { got = true; }); setTimeout(() => res(!got), ms); });

describe('real-time attendance (Socket.IO)', () => {
  it('rejects unauthenticated and invalid connections', async () => {
    await expect(connected(sock())).rejects.toThrow('UNAUTHORIZED');
    await expect(connected(sock('not.a.jwt'))).rejects.toThrow('UNAUTHORIZED');
  });

  it('pushes a scan to subscribed organizers immediately, with the summary reflecting it', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    const org = sock(t.t.organizer);
    await connected(org);
    expect(await subscribe(org, ev.id)).toEqual({ ok: true });
    const token = await tokenOf(people[0]!, ev.id);
    const pending = next(org, 'attendance:update');
    expect((await scan(t.t.organizer, ev.id, { token, mode: 'check_in' })).status).toBe(200);
    const msg = await pending;
    expect(msg).toMatchObject({ type: 'check_in', eventId: ev.id, attendee: { name: people[0]!.user.name, state: 'checked_in' } });
    expect(JSON.stringify(msg)).not.toContain(token);
    expect(JSON.stringify(msg)).not.toContain(people[0]!.user.email);

    const out = next(org, 'attendance:update');
    await scan(t.t.organizer, ev.id, { token, mode: 'check_out' });
    expect((await out).attendee.state).toBe('checked_out');
  });

  it('does not let other tenants, students or the wrong event listen in', async () => {
    const { t, ev, people } = await scenario(1);
    await startEvent(ev);
    const other = await makeTenant();
    const foreign = sock(other.t.organizer); await connected(foreign);
    expect(await subscribe(foreign, ev.id)).toEqual({ ok: false, error: 'NOT_FOUND' });
    const foreignAdmin = sock(other.t.admin); await connected(foreignAdmin);
    expect(await subscribe(foreignAdmin, ev.id)).toEqual({ ok: false, error: 'NOT_FOUND' });
    const student = sock(people[0]!.token); await connected(student);
    expect(await subscribe(student, ev.id)).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await subscribe(foreign, 'nonsense')).toEqual({ ok: false, error: 'NOT_FOUND' });

    const quiet = Promise.all([silent(foreign, 'attendance:update'), silent(student, 'attendance:update')]);
    await scan(t.t.organizer, ev.id, { token: await tokenOf(people[0]!, ev.id), mode: 'check_in' });
    expect(await quiet).toEqual([true, true]);
  });

  it('delivers notifications to the student’s own sockets only', async () => {
    const { t, ev, people } = await scenario(2);
    await startEvent(ev);
    const mine = sock(people[0]!.token); const theirs = sock(people[1]!.token);
    await Promise.all([connected(mine), connected(theirs)]);
    const got = next(mine, 'notification:new');
    const quiet = silent(theirs, 'notification:new');
    await scan(t.t.organizer, ev.id, { token: await tokenOf(people[0]!, ev.id), mode: 'check_in' });
    expect(await got).toMatchObject({ type: 'attendance_checkin' });
    expect(await quiet).toBe(true);
  });

  it('keeps working for an event even after other events’ rooms were joined (rooms are per event)', async () => {
    const { t, ev, people } = await scenario(1);
    const t2 = await scenario(1);
    await startEvent(ev); await startEvent(t2.ev);
    const org = sock(t.t.organizer); await connected(org);
    await subscribe(org, ev.id);
    const quiet = silent(org, 'attendance:update');
    await scan(t2.t.t.organizer, t2.ev.id, { token: await tokenOf(t2.people[0]!, t2.ev.id), mode: 'check_in' });
    expect(await quiet).toBe(true);
    void people; void registerFor; void makeStudent;
  });
});
