import { describe, expect, it } from 'vitest';
import { ConversationParticipant, Department, Event } from '../src/models';
import { DELETE, GET, PATCH, POST, chatWorld, eventWithChat, makeEvent, makeStudent, makeTenant, makeUser, openDm, registeredStudent, send, tokenFor } from './chat.helpers';

describe('direct conversations', () => {
  it('lets two people of the same college message each other, and is idempotent from both sides', async () => {
    const { a, s2 } = await chatWorld();
    const c1 = await openDm(a.t.student, s2.user.id);
    expect(await openDm(a.t.student, s2.user.id)).toBe(c1);
    expect(await openDm(s2.token, a.student.id)).toBe(c1); // same chat when the other person opens it
    const detail = await GET(s2.token, `/chat/conversations/${c1}`);
    expect(detail.body.data).toMatchObject({ type: 'direct', direct: { userId: a.student.id }, level: 'write' });
  });

  it('supports student<->organizer and organizer<->student in both directions', async () => {
    const { a } = await chatWorld();
    const c = await openDm(a.t.student, a.organizer.id);
    expect((await send(a.t.organizer, c, 'Welcome!')).status).toBe(201);
    expect((await send(a.t.student, c, 'Thanks')).status).toBe(201);
  });

  it('refuses self-messaging, unknown ids and suspended people', async () => {
    const { a, s2 } = await chatWorld();
    expect((await POST(a.t.student, '/chat/conversations/direct', { userId: a.student.id })).status).toBe(400);
    expect((await POST(a.t.student, '/chat/conversations/direct', { userId: '64b64b64b64b64b64b64b64b' })).status).toBe(404);
    s2.user.status = 'suspended'; await s2.user.save();
    expect((await POST(a.t.student, '/chat/conversations/direct', { userId: s2.user.id })).status).toBe(404);
  });

  it('never lets people of different colleges message each other without a shared event', async () => {
    const { a, b } = await chatWorld();
    expect((await POST(a.t.student, '/chat/conversations/direct', { userId: b.student.id })).status).toBe(404);
    expect((await POST(a.t.admin, '/chat/conversations/direct', { userId: b.admin.id })).status).toBe(404);
  });

  it('allows cross-college contact through a shared event: co-registered students, and student<->that event\'s organizer', async () => {
    const { a, b } = await chatWorld();
    const ev = await makeEvent(a, { allowExternalColleges: true });
    const mine = await registeredStudent(ev, a.college._id);
    const foreign = await registeredStudent(ev, b.college._id);
    const dm = await openDm(foreign.token, mine.user.id);
    expect((await send(mine.token, dm, 'hi from college A')).status).toBe(201);
    const withOrganizer = await openDm(foreign.token, a.organizer.id);
    expect((await send(a.t.organizer, withOrganizer, 'welcome')).status).toBe(201);
    // ...but the foreign student still cannot reach someone who is not part of the event
    expect((await POST(foreign.token, '/chat/conversations/direct', { userId: a.judge.id })).status).toBe(404);
    // a college admin manages every event of their college, so a registered participant may reach them as well
    expect((await POST(foreign.token, '/chat/conversations/direct', { userId: a.admin.id })).status).toBe(200);
  });

  it('keeps a direct chat private: outsiders get 404 on every route, even inside the same college', async () => {
    const { a, s2, s3 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    await send(a.t.student, c, 'secret plans');
    for (const t of [s3.token, a.t.admin, a.t.organizer]) {
      expect((await GET(t, `/chat/conversations/${c}`)).status).toBe(404);
      expect((await GET(t, `/chat/conversations/${c}/messages`)).status).toBe(404);
      expect((await send(t, c, 'intruder')).status).toBe(404);
    }
  });

  it('read-only once the cross-college relationship ends (registration cancelled)', async () => {
    const { a, b } = await chatWorld();
    const ev = await makeEvent(a, { allowExternalColleges: true });
    const mine = await registeredStudent(ev, a.college._id);
    const foreign = await registeredStudent(ev, b.college._id);
    const dm = await openDm(foreign.token, mine.user.id);
    expect((await send(mine.token, dm, 'hello')).status).toBe(201);
    const reg = (await (await import('../src/models')).Registration.findOne({ eventId: ev.id, userId: foreign.user.id }))!;
    reg.status = 'cancelled'; await reg.save();
    const after = await send(mine.token, dm, 'still there?');
    expect(after.status).toBe(403);
    expect((await GET(mine.token, `/chat/conversations/${dm}/messages`)).status).toBe(200); // history stays readable
  });
});

describe('conversation list', () => {
  it('lists recent conversations first with unread counts and previews', async () => {
    const { a, s2, s3 } = await chatWorld();
    const c1 = await openDm(s2.token, a.student.id);
    await send(s2.token, c1, 'first');
    const c2 = await openDm(s3.token, a.student.id);
    await send(s3.token, c2, 'second');
    await send(s3.token, c2, 'third');
    const list = await GET(a.t.student, '/chat/conversations', { type: 'direct' });
    expect(list.status).toBe(200);
    expect(list.body.data.map((c: any) => c.id)).toEqual([c2, c1]);
    expect(list.body.data[0]).toMatchObject({ unread: 2, lastMessage: { preview: 'third' }, direct: { userId: s3.user.id } });
    expect(list.body.summary).toMatchObject({ unread: 3, unreadConversations: 2 });
  });

  it('supports search, pagination metadata and archive/mute per user', async () => {
    const { a, s2, s3 } = await chatWorld();
    const c1 = await openDm(a.t.student, s2.user.id);
    await openDm(a.t.student, s3.user.id);
    const found = await GET(a.t.student, '/chat/conversations', { q: s2.user.name });
    expect(found.body.data.map((c: any) => c.id)).toEqual([c1]);
    expect((await GET(a.t.student, '/chat/conversations', { limit: 1 })).body.meta).toMatchObject({ total: 2, totalPages: 2 });

    expect((await PATCH(a.t.student, `/chat/conversations/${c1}/me`, { archived: true })).body.data.archived).toBe(true);
    expect((await GET(a.t.student, '/chat/conversations')).body.data.map((c: any) => c.id)).not.toContain(c1);
    expect((await GET(a.t.student, '/chat/conversations', { archived: 'true' })).body.data.map((c: any) => c.id)).toEqual([c1]);
    expect((await GET(s2.token, '/chat/conversations')).body.data.map((c: any) => c.id)).toContain(c1); // the other person is unaffected

    const muted = await PATCH(a.t.student, `/chat/conversations/${c1}/me`, { mute: '8h' });
    expect(muted.body.data.mutedUntil).toBeTruthy();
    expect((await PATCH(a.t.student, `/chat/conversations/${c1}/me`, { mute: 'off' })).body.data.mutedUntil).toBeNull();
    expect((await PATCH(a.t.student, `/chat/conversations/${c1}/me`, { mute: 'bogus' })).status).toBe(400);
  });
});

describe('event chats', () => {
  it('is created automatically when an organizer publishes an event', async () => {
    const t = await makeTenant();
    const ev = await makeEvent(t, { status: 'approved' });
    expect((await GET(t.t.organizer, '/chat/events/available')).body.data).toEqual([]); // approved events have no chat yet
    const res = await POST(t.t.organizer, `/events/${ev.id}/transition`, { action: 'publish' });
    expect(res.status).toBe(200);
    const avail = (await GET(t.t.organizer, '/chat/events/available')).body.data;
    expect(avail).toEqual([expect.objectContaining({ eventId: ev.id, joined: true })]);
    expect(avail[0].conversationId).toBeTruthy();
  });

  it('lets only qualifying registrants join; shows event information', async () => {
    const t = await makeTenant();
    const { ev, convId } = await eventWithChat(t);
    const stranger = await makeStudent(t.college._id);
    expect((await POST(stranger.token, `/chat/events/${ev.id}/conversation`)).status).toBe(403);
    expect((await GET(stranger.token, `/chat/conversations/${convId}`)).status).toBe(404);
    const reg = await registeredStudent(ev, t.college._id);
    const joined = await POST(reg.token, `/chat/events/${ev.id}/conversation`);
    expect(joined.status).toBe(200);
    expect(joined.body.data).toMatchObject({ type: 'event', id: convId, level: 'write', event: { id: ev.id, title: ev.title, status: 'registration_open' } });
    expect((await send(reg.token, convId, 'Hello everyone')).status).toBe(201);
    expect((await POST(reg.token, `/chat/events/${ev.id}/conversation`)).body.data.id).toBe(convId); // idempotent
  });

  it('keeps waitlisted people out unless the organizers allow them', async () => {
    const t = await makeTenant();
    const { ev, convId } = await eventWithChat(t, { capacity: 1 });
    await registeredStudent(ev, t.college._id);
    const waiting = await registeredStudent(ev, t.college._id);
    expect((await POST(waiting.token, `/chat/events/${ev.id}/conversation`)).status).toBe(403);
    expect((await PATCH(t.t.organizer, `/chat/conversations/${convId}`, { eventPolicy: { allowWaitlisted: true } })).status).toBe(200);
    expect((await POST(waiting.token, `/chat/events/${ev.id}/conversation`)).status).toBe(200);
  });

  it('isolates tenants: other colleges\' staff and students get 404, never 403', async () => {
    const { a, b } = await chatWorld();
    const { ev, convId } = await eventWithChat(a);
    for (const t of [b.t.admin, b.t.organizer, b.t.student]) {
      expect((await GET(t, `/chat/conversations/${convId}`)).status).toBe(404);
      expect((await GET(t, `/chat/conversations/${convId}/messages`)).status).toBe(404);
      expect((await send(t, convId, 'hi')).status).toBe(404);
    }
    expect((await POST(b.t.admin, `/chat/events/${ev.id}/conversation`)).status).toBe(404);
    // an unassigned organizer of the SAME college has no access either
    const other = await makeUser({ role: 'organizer', collegeId: a.college._id });
    expect((await GET(await tokenFor(other), `/chat/conversations/${convId}`)).status).toBe(404);
    // but the college admin does
    expect((await GET(a.t.admin, `/chat/conversations/${convId}`)).status).toBe(200);
  });

  it('removes access immediately when a registration is cancelled', async () => {
    const t = await makeTenant();
    const { ev, convId } = await eventWithChat(t);
    const s = await registeredStudent(ev, t.college._id);
    await POST(s.token, `/chat/events/${ev.id}/conversation`);
    expect((await send(s.token, convId, 'in')).status).toBe(201);
    const regs = (await GET(s.token, '/registrations/mine')).body.data;
    const cancel = await POST(s.token, `/registrations/${regs[0].id}/cancel`);
    expect(cancel.status).toBe(200);
    expect((await GET(s.token, `/chat/conversations/${convId}/messages`)).status).toBe(404);
    expect((await GET(s.token, '/chat/conversations')).body.data.map((c: any) => c.id)).not.toContain(convId);
  });

  it('revokes participant access when the event is cancelled (default policy) but managers keep read access', async () => {
    const t = await makeTenant();
    const { ev, convId } = await eventWithChat(t);
    const s = await registeredStudent(ev, t.college._id);
    await POST(s.token, `/chat/events/${ev.id}/conversation`);
    const res = await POST(t.t.admin, `/events/${ev.id}/transition`, { action: 'cancel', note: 'Venue unavailable' });
    expect(res.status).toBe(200);
    expect((await GET(s.token, `/chat/conversations/${convId}`)).status).toBe(404);
    const mgr = await GET(t.t.organizer, `/chat/conversations/${convId}`);
    expect(mgr.body.data.level).toBe('read');
    expect((await send(t.t.organizer, convId, 'x')).status).toBe(403);
  });

  it('can keep a read-only archive after cancellation, and locks after the configured days', async () => {
    const t = await makeTenant();
    const { ev, convId } = await eventWithChat(t);
    const s = await registeredStudent(ev, t.college._id);
    await POST(s.token, `/chat/events/${ev.id}/conversation`);
    await send(s.token, convId, 'before');
    await PATCH(t.t.organizer, `/chat/conversations/${convId}`, { eventPolicy: { postCancel: 'read_only' } });
    await POST(t.t.admin, `/events/${ev.id}/transition`, { action: 'cancel' });
    expect((await GET(s.token, `/chat/conversations/${convId}/messages`)).status).toBe(200);
    expect((await send(s.token, convId, 'after')).status).toBe(403);

    const t2 = await makeTenant();
    const second = await eventWithChat(t2);
    const late = await registeredStudent(second.ev, t2.college._id);
    await POST(late.token, `/chat/events/${second.ev.id}/conversation`);
    // the event ended 19 days ago (the default policy locks participants 7 days after the end)
    await Event.updateOne({ _id: second.ev._id }, { $set: { status: 'completed', startAt: new Date(Date.now() - 20 * 86_400_000), endAt: new Date(Date.now() - 19 * 86_400_000) } });
    expect((await send(late.token, second.convId, 'too late')).status).toBe(403); // 7-day default lock passed
    expect((await GET(late.token, `/chat/conversations/${second.convId}/messages`)).status).toBe(200);
    expect((await send(t2.t.organizer, second.convId, 'organizers can still post')).status).toBe(201);
  });

  it('supports organizer-only announcements and "announcements only" mode', async () => {
    const t = await makeTenant();
    const { ev, convId } = await eventWithChat(t);
    const s = await registeredStudent(ev, t.college._id);
    await POST(s.token, `/chat/events/${ev.id}/conversation`);
    expect((await send(s.token, convId, 'fake news', { kind: 'announcement' })).status).toBe(403);
    const ann = await send(t.t.organizer, convId, 'Doors open at 9am', { kind: 'announcement' });
    expect(ann.status).toBe(201);
    expect(ann.body.data.kind).toBe('announcement');
    await PATCH(t.t.organizer, `/chat/conversations/${convId}`, { postingPolicy: 'admins_only' });
    expect((await GET(s.token, `/chat/conversations/${convId}`)).body.data.level).toBe('react');
    expect((await send(s.token, convId, 'question')).status).toBe(403);
  });

  it('lets managers remove a participant, who then cannot rejoin by themselves', async () => {
    const t = await makeTenant();
    const { ev, convId } = await eventWithChat(t);
    const s = await registeredStudent(ev, t.college._id);
    await POST(s.token, `/chat/events/${ev.id}/conversation`);
    expect((await DELETE(t.t.organizer, `/chat/conversations/${convId}/participants/${s.user.id}`)).status).toBe(200);
    expect((await GET(s.token, `/chat/conversations/${convId}`)).status).toBe(404);
    expect((await POST(s.token, `/chat/events/${ev.id}/conversation`)).status).toBe(403);
    expect((await POST(t.t.organizer, `/chat/conversations/${convId}/participants`, { userIds: [s.user.id] })).status).toBe(200);
    expect((await GET(s.token, `/chat/conversations/${convId}`)).status).toBe(200);
  });

  it('rejects chats for events that are not published yet', async () => {
    const t = await makeTenant();
    const draft = await makeEvent(t, { status: 'draft' });
    expect((await POST(t.t.organizer, `/chat/events/${draft.id}/conversation`)).status).toBe(409);
    await Event.deleteOne({ _id: draft._id });
  });
});

describe('college channels', () => {
  it('only a college admin can create channels', async () => {
    const { a } = await chatWorld();
    const body = { name: 'Announcements', channelKind: 'announcement' };
    for (const t of [a.t.student, a.t.organizer, a.t.judge]) expect((await POST(t, '/chat/conversations/channels', body)).status).toBe(403);
    expect((await POST(a.t.admin, '/chat/conversations/channels', body)).status).toBe(201);
    expect((await POST(a.t.admin, '/chat/conversations/channels', body)).status).toBe(409); // names are unique per college
  });

  it('enrols the whole college in announcement channels (including people who join later) and keeps it admin-posted', async () => {
    const { a, b } = await chatWorld();
    const created = await POST(a.t.admin, '/chat/conversations/channels', { name: 'College News', channelKind: 'announcement', description: 'Official updates' });
    const id = created.body.data.id;
    expect(created.body.data).toMatchObject({ postingPolicy: 'admins_only', audience: 'college', isModerator: true });
    const mine = (await GET(a.t.student, '/chat/conversations', { type: 'channel' })).body.data;
    expect(mine.map((c: any) => c.id)).toEqual([id]);
    expect(mine[0]).toMatchObject({ name: 'College News', level: 'react', isModerator: false });
    const late = await makeStudent(a.college._id); // joined after the channel existed
    expect((await GET(late.token, '/chat/conversations', { type: 'channel' })).body.data.map((c: any) => c.id)).toEqual([id]);
    expect((await send(a.t.student, id, 'hello')).status).toBe(403);
    expect((await send(a.t.admin, id, 'Exams start Monday', { kind: 'announcement' })).status).toBe(201);
    // other colleges see nothing, and cannot open it by id
    expect((await GET(b.t.student, '/chat/conversations', { type: 'channel' })).body.data).toEqual([]);
    expect((await GET(b.t.admin, `/chat/conversations/${id}`)).status).toBe(404);
    expect((await GET(b.t.student, `/chat/conversations/${id}/messages`)).status).toBe(404);
  });

  it('department channels reach only that department; organizer channels only organizers and admins', async () => {
    const { a } = await chatWorld();
    const other = await Department.create({ collegeId: a.college._id, name: 'Mechanical', code: 'ME' });
    const dm = await POST(a.t.admin, '/chat/conversations/channels', { name: 'CS Students', channelKind: 'department', departmentId: a.dept.id });
    const mech = await makeUser({ role: 'student', collegeId: a.college._id, departmentId: other._id });
    const org = await POST(a.t.admin, '/chat/conversations/channels', { name: 'Organizer Lounge', channelKind: 'organizers' });
    const ids = async (token: string) => (await GET(token, '/chat/conversations', { type: 'channel' })).body.data.map((c: any) => c.id);
    expect(await ids(a.t.student)).toContain(dm.body.data.id);
    expect(await ids(a.t.student)).not.toContain(org.body.data.id);
    expect(await ids(await tokenFor(mech))).not.toContain(dm.body.data.id);
    expect(await ids(a.t.organizer)).toContain(org.body.data.id);
    expect((await POST(a.t.admin, '/chat/conversations/channels', { name: 'Bad', channelKind: 'department' })).status).toBe(400);
  });

  it('invite-only channels: members are invited and removed, outsiders get 404, cross-college invites fail', async () => {
    const { a, b, s2 } = await chatWorld();
    const ch = (await POST(a.t.admin, '/chat/conversations/channels', { name: 'Core Team', channelKind: 'custom' })).body.data.id;
    expect((await GET(s2.token, `/chat/conversations/${ch}`)).status).toBe(404);
    expect((await POST(a.t.admin, `/chat/conversations/${ch}/participants`, { userIds: [b.student.id] })).status).toBe(404); // not a member of this college
    expect((await POST(a.t.admin, `/chat/conversations/${ch}/participants`, { userIds: [s2.user.id] })).body.data.added).toBe(1);
    expect((await send(s2.token, ch, 'thanks for adding me')).status).toBe(201);
    const members = (await GET(s2.token, `/chat/conversations/${ch}/participants`)).body.data;
    expect(members.map((m: any) => m.userId)).toContain(s2.user.id);
    expect((await POST(s2.token, `/chat/conversations/${ch}/participants`, { userIds: [a.student.id] })).status).toBe(403); // plain members cannot invite
    expect((await DELETE(a.t.admin, `/chat/conversations/${ch}/participants/${s2.user.id}`)).status).toBe(200);
    expect((await GET(s2.token, `/chat/conversations/${ch}`)).status).toBe(404);
  });

  it('moderator role, member silencing and closing a channel', async () => {
    const { a, s2, s3 } = await chatWorld();
    const ch = (await POST(a.t.admin, '/chat/conversations/channels', { name: 'General', channelKind: 'general' })).body.data.id;
    expect((await PATCH(a.t.admin, `/chat/conversations/${ch}/participants/${s2.user.id}`, { role: 'moderator' })).status).toBe(200);
    expect((await POST(s2.token, `/chat/conversations/${ch}/participants/${s3.user.id}/silence`, { minutes: 30 })).status).toBe(200);
    expect((await send(s3.token, ch, 'can I talk?')).status).toBe(403);
    expect((await GET(s3.token, `/chat/conversations/${ch}/messages`)).status).toBe(200);
    expect((await POST(s2.token, `/chat/conversations/${ch}/participants/${s3.user.id}/unsilence`)).status).toBe(200);
    expect((await send(s3.token, ch, 'now I can')).status).toBe(201);
    expect((await POST(s3.token, `/chat/conversations/${ch}/participants/${s2.user.id}/silence`, { minutes: 5 })).status).toBe(403); // members cannot moderate
    expect((await POST(s2.token, `/chat/conversations/${ch}/participants/${a.admin.id}/silence`, { minutes: 5 })).status).toBe(403); // admins are protected
    expect((await PATCH(a.t.admin, `/chat/conversations/${ch}`, { status: 'closed' })).status).toBe(200);
    expect((await send(s3.token, ch, 'anyone?')).status).toBe(409);
  });

  it('members can leave and rejoin an audience channel; removed members cannot', async () => {
    const { a, s2 } = await chatWorld();
    const ch = (await POST(a.t.admin, '/chat/conversations/channels', { name: 'Clubs', channelKind: 'general' })).body.data.id;
    expect((await POST(s2.token, `/chat/conversations/${ch}/leave`)).status).toBe(200);
    expect((await GET(s2.token, `/chat/conversations/${ch}`)).status).toBe(404);
    expect((await GET(s2.token, '/chat/channels/discover')).body.data.map((c: any) => c.id)).toContain(ch);
    expect((await POST(s2.token, `/chat/conversations/${ch}/join`)).status).toBe(200);
    await DELETE(a.t.admin, `/chat/conversations/${ch}/participants/${s2.user.id}`);
    expect((await POST(s2.token, `/chat/conversations/${ch}/join`)).status).toBe(403);
  });

  it('platform admins cannot read college channels', async () => {
    const { a } = await chatWorld();
    const ch = (await POST(a.t.admin, '/chat/conversations/channels', { name: 'Private', channelKind: 'general' })).body.data.id;
    const sa = await makeUser({ role: 'super_admin' });
    expect((await GET(await tokenFor(sa), `/chat/conversations/${ch}`)).status).toBe(404);
  });
});

describe('directory', () => {
  it('lists same-college people only, searchable by name', async () => {
    const { a, b, s2 } = await chatWorld();
    const all = (await GET(a.t.student, '/chat/directory')).body.data;
    expect(all.map((u: any) => u.id)).toContain(s2.user.id);
    expect(all.map((u: any) => u.id)).not.toContain(a.student.id);
    expect(all.map((u: any) => u.id)).not.toContain(b.student.id);
    const q = (await GET(a.t.student, '/chat/directory', { q: s2.user.name.slice(0, 7) })).body.data;
    expect(q.map((u: any) => u.id)).toContain(s2.user.id);
  });

  it('event directory: organizers see registrants; registrants see organizers; strangers see nothing', async () => {
    const t = await makeTenant();
    const ev = await makeEvent(t);
    const reg = await registeredStudent(ev, t.college._id);
    expect((await GET(t.t.organizer, '/chat/directory', { eventId: ev.id })).body.data.map((u: any) => u.id)).toContain(reg.user.id);
    expect((await GET(reg.token, '/chat/directory', { eventId: ev.id })).body.data.map((u: any) => u.id)).toContain(t.organizer.id);
    const stranger = await makeStudent();
    expect((await GET(stranger.token, '/chat/directory', { eventId: ev.id })).status).toBe(404);
  });
});

describe('model guarantees', () => {
  it('has unique membership rows per user and conversation', async () => {
    const { a, s2 } = await chatWorld();
    const c = await openDm(a.t.student, s2.user.id);
    expect(await ConversationParticipant.countDocuments({ conversationId: c })).toBe(2);
    await openDm(a.t.student, s2.user.id);
    expect(await ConversationParticipant.countDocuments({ conversationId: c })).toBe(2);
  });
});
