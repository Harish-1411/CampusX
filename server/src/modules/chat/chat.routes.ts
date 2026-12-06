import express, { Router } from 'express';
import type { Limiters } from '../../middleware/rateLimit';
import { authenticate } from '../../middleware/authenticate';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { created, ok } from '../../utils/response';
import { Errors } from '../../utils/errors';
import { CHAT_MAX_UPLOAD_BYTES } from '@campusx/shared';
import { authorizeDownload, uploadAttachment } from './attachments.service';
import { isInlineSafe } from './chat.files';
import { chatStorage } from './chat.storage';
import * as c from './conversations.service';
import * as m from './messages.service';
import * as mod from './moderation.service';
import { presenceFor } from './presence.service';
import * as v from './chat.validation';

/** Every route is authenticated and rate-limited per user. Authorization lives in chat.access (never in the route). */
export function chatRoutes(limiters: Limiters) {
  const r = Router();
  r.use(authenticate, limiters.chat);
  const auth = (req: express.Request) => req.auth!;

  // --- conversations -------------------------------------------------------
  r.get('/conversations', validate({ query: v.listConversationsQuery }), asyncHandler(async (req, res) => {
    const { items, meta, summary } = await c.listConversations(auth(req), req.query as any);
    res.json({ success: true, data: items, meta, summary });
  }));
  r.get('/conversations/unread', asyncHandler(async (req, res) => ok(res, await c.unreadSummary(auth(req)))));
  r.post('/conversations/direct', limiters.chatSend, validate({ body: v.openDirectBody }), asyncHandler(async (req, res) => ok(res, await c.openDirect(auth(req), req.body.userId, req))));
  r.post('/conversations/channels', limiters.chatSend, validate({ body: v.channelBody }), asyncHandler(async (req, res) => created(res, await c.createChannel(auth(req), req.body, req))));
  r.get('/channels/discover', asyncHandler(async (req, res) => ok(res, await c.discoverChannels(auth(req)))));
  r.get('/conversations/:id', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await c.getConversation(auth(req), req.params.id!))));
  r.patch('/conversations/:id', validate({ params: v.idParam, body: v.updateConversationBody }), asyncHandler(async (req, res) => ok(res, await c.updateConversation(auth(req), req.params.id!, req.body, req))));
  r.patch('/conversations/:id/me', validate({ params: v.idParam, body: v.myStateBody }), asyncHandler(async (req, res) => ok(res, await c.updateMyState(auth(req), req.params.id!, req.body))));
  r.post('/conversations/:id/leave', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await c.leaveConversation(auth(req), req.params.id!))));
  r.post('/conversations/:id/join', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await c.rejoinChannel(auth(req), req.params.id!))));

  // --- event chats ---------------------------------------------------------
  r.get('/events/available', asyncHandler(async (req, res) => ok(res, await c.availableEventChats(auth(req)))));
  r.post('/events/:eventId/conversation', validate({ params: v.eventParam }), asyncHandler(async (req, res) => ok(res, await c.joinEventConversation(auth(req), req.params.eventId!, req))));

  // --- members -------------------------------------------------------------
  r.get('/conversations/:id/participants', validate({ params: v.idParam, query: v.participantsQuery }), asyncHandler(async (req, res) => {
    const { items, meta } = await c.listParticipants(auth(req), req.params.id!, req.query as any);
    ok(res, items, 200, meta);
  }));
  r.post('/conversations/:id/participants', limiters.chatSend, validate({ params: v.idParam, body: v.addParticipantsBody }), asyncHandler(async (req, res) => ok(res, await c.addParticipants(auth(req), req.params.id!, req.body.userIds, req))));
  r.delete('/conversations/:id/participants/:userId', validate({ params: v.idUserParams }), asyncHandler(async (req, res) => ok(res, await c.removeParticipant(auth(req), req.params.id!, req.params.userId!, req))));
  r.patch('/conversations/:id/participants/:userId', validate({ params: v.idUserParams, body: v.roleBody }), asyncHandler(async (req, res) => ok(res, await c.setParticipantRole(auth(req), req.params.id!, req.params.userId!, req.body.role, req))));
  r.post('/conversations/:id/participants/:userId/silence', validate({ params: v.idUserParams, body: v.silenceBody }), asyncHandler(async (req, res) => ok(res, await c.silenceParticipant(auth(req), req.params.id!, req.params.userId!, req.body.minutes, req))));
  r.post('/conversations/:id/participants/:userId/unsilence', validate({ params: v.idUserParams }), asyncHandler(async (req, res) => ok(res, await c.silenceParticipant(auth(req), req.params.id!, req.params.userId!, null, req))));

  // --- messages ------------------------------------------------------------
  r.get('/conversations/:id/messages', validate({ params: v.idParam, query: v.messagesQuery }), asyncHandler(async (req, res) => {
    const { items, ...rest } = await m.listMessages(auth(req), req.params.id!, req.query as any);
    res.json({ success: true, data: items, meta: rest });
  }));
  r.post('/conversations/:id/messages', limiters.chatSend, validate({ params: v.idParam, body: v.sendBody }), asyncHandler(async (req, res) => {
    const { message, duplicate } = await m.sendMessage(auth(req), req.params.id!, req.body, req);
    res.status(duplicate ? 200 : 201).json({ success: true, data: message, meta: { duplicate } });
  }));
  r.post('/conversations/:id/read', validate({ params: v.idParam, body: v.readBody }), asyncHandler(async (req, res) => ok(res, await m.markRead(auth(req), req.params.id!, req.body.seq))));
  r.patch('/messages/:id', limiters.chatSend, validate({ params: v.idParam, body: v.editBody }), asyncHandler(async (req, res) => ok(res, await m.editMessage(auth(req), req.params.id!, req.body))));
  r.delete('/messages/:id', limiters.chatSend, validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await m.deleteMessage(auth(req), req.params.id!, req))));
  r.post('/messages/:id/reactions', limiters.chatSend, validate({ params: v.idParam, body: v.reactionBody }), asyncHandler(async (req, res) => ok(res, await m.addReaction(auth(req), req.params.id!, req.body.emoji))));
  r.delete('/messages/:id/reactions/:emoji', limiters.chatSend, validate({ params: v.reactionParams }), asyncHandler(async (req, res) => ok(res, await m.removeReaction(auth(req), req.params.id!, req.params.emoji!))));
  r.post('/messages/:id/report', limiters.chatSend, validate({ params: v.idParam, body: v.reportBody }), asyncHandler(async (req, res) => ok(res, await mod.reportMessage(auth(req), req.params.id!, req.body, req))));
  r.get('/search/messages', validate({ query: v.searchQuery }), asyncHandler(async (req, res) => {
    const { items, meta } = await m.searchMessages(auth(req), req.query as any);
    ok(res, items, 200, meta);
  }));

  // --- attachments ---------------------------------------------------------
  // Raw body upload (no multipart dependency). The file name travels in X-File-Name; the declared content type is ignored.
  r.post('/conversations/:id/attachments', limiters.chatUpload, validate({ params: v.idParam }), express.raw({ type: () => true, limit: CHAT_MAX_UPLOAD_BYTES + 1024 }), asyncHandler(async (req, res) => {
    const rawName = req.get('x-file-name');
    let name: string | undefined;
    try { name = rawName ? decodeURIComponent(rawName) : undefined; } catch { throw Errors.badRequest('Invalid file name'); }
    created(res, await uploadAttachment(auth(req), req.params.id!, { name, data: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0) }));
  }));
  r.get('/attachments/:id', validate({ params: v.attachmentParams, query: v.downloadQuery }), asyncHandler(async (req, res) => {
    const att = await authorizeDownload(auth(req), req.params.id!);
    const inline = (req.query as any).inline === '1' && isInlineSafe(att.mimeType); // only raster images are ever shown inline
    res.setHeader('Content-Type', att.mimeType);
    res.setHeader('Content-Length', String(att.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${att.originalName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(att.originalName)}`);
    const stream = chatStorage.stream(att.storageKey);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }));

  // --- moderation ----------------------------------------------------------
  r.get('/conversations/:id/reports', validate({ params: v.idParam, query: v.reportsQuery }), asyncHandler(async (req, res) => {
    const { items, meta } = await mod.listReports(auth(req), req.params.id!, req.query as any);
    ok(res, items, 200, meta);
  }));
  r.post('/reports/:id/resolve', validate({ params: v.idParam, body: v.resolveBody }), asyncHandler(async (req, res) => ok(res, await mod.resolveReport(auth(req), req.params.id!, req.body, req))));

  // --- people & presence ---------------------------------------------------
  r.get('/directory', validate({ query: v.directoryQuery }), asyncHandler(async (req, res) => ok(res, await c.searchDirectory(auth(req), req.query as any))));
  r.get('/presence', validate({ query: v.presenceQuery }), asyncHandler(async (req, res) => {
    const map = await presenceFor(auth(req).userId, String((req.query as any).userIds).split(','));
    ok(res, Object.fromEntries(map));
  }));
  return r;
}
