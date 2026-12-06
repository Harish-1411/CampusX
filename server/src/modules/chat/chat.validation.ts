import { z } from 'zod';
import { CHANNEL_AUDIENCES, CHANNEL_KINDS, CHAT_LIMITS, MUTE_OPTIONS, POSTING_POLICIES, REPORT_REASONS } from '@campusx/shared';
import { objectId, pageQuery } from '../../utils/validation';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
export const idParam = z.object({ id: objectId });
export const idUserParams = z.object({ id: objectId, userId: objectId });

export const listConversationsQuery = z.object({ ...pageQuery, limit: z.coerce.number().int().min(1).max(100).default(50), type: z.enum(['direct', 'event', 'channel']).optional(), archived: bool.optional(), muted: bool.optional(), q: z.string().trim().max(100).optional() });
export const openDirectBody = z.object({ userId: objectId }).strict();

export const channelBody = z.object({
  name: z.string().trim().min(2).max(CHAT_LIMITS.maxChannelNameLength),
  description: z.string().trim().max(CHAT_LIMITS.maxDescriptionLength).optional(),
  channelKind: z.enum(CHANNEL_KINDS),
  audience: z.enum(CHANNEL_AUDIENCES).optional(),
  departmentId: objectId.optional(),
  postingPolicy: z.enum(POSTING_POLICIES).optional(),
  memberIds: z.array(objectId).max(500).optional(),
}).strict();

export const updateConversationBody = z.object({
  name: z.string().trim().min(2).max(CHAT_LIMITS.maxChannelNameLength).optional(),
  description: z.string().trim().max(CHAT_LIMITS.maxDescriptionLength).optional(),
  postingPolicy: z.enum(POSTING_POLICIES).optional(),
  status: z.enum(['active', 'closed']).optional(),
  eventPolicy: z.object({
    allowWaitlisted: z.boolean().optional(),
    postCancel: z.enum(['revoke', 'read_only']).optional(),
    lockAfterDays: z.number().int().min(0).max(365).nullable().optional(),
  }).strict().optional(),
}).strict();

export const myStateBody = z.object({ mute: z.enum(MUTE_OPTIONS).optional(), archived: z.boolean().optional() }).strict();

export const participantsQuery = z.object({ ...pageQuery, limit: z.coerce.number().int().min(1).max(100).default(50), q: z.string().trim().max(100).optional() });
export const addParticipantsBody = z.object({ userIds: z.array(objectId).min(1).max(CHAT_LIMITS.maxInviteBatch) }).strict();
export const roleBody = z.object({ role: z.enum(['moderator', 'member']) }).strict();
export const silenceBody = z.object({ minutes: z.number().int().min(1).max(60 * 24 * 30) }).strict();

export const messagesQuery = z.object({
  before: z.coerce.number().int().min(1).optional(),
  after: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(CHAT_LIMITS.messagePageSize),
});
export const sendBody = z.object({
  body: z.string().max(CHAT_LIMITS.maxMessageLength * 2).optional(), // sanitised, then re-checked against the real limit below
  clientMessageId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'Invalid client id').optional(),
  replyToId: objectId.optional(),
  attachmentIds: z.array(objectId).max(CHAT_LIMITS.maxAttachmentsPerMessage).optional(),
  kind: z.enum(['text', 'announcement']).optional(),
}).strict().superRefine((v, ctx) => { if ((v.body ?? '').length > CHAT_LIMITS.maxMessageLength) ctx.addIssue({ code: 'custom', path: ['body'], message: `Messages can be at most ${CHAT_LIMITS.maxMessageLength} characters` }); });
export const editBody = z.object({ body: z.string().max(CHAT_LIMITS.maxMessageLength) }).strict();
export const reactionBody = z.object({ emoji: z.string().min(1).max(16) }).strict();
export const reactionParams = z.object({ id: objectId, emoji: z.string().min(1).max(32) });
export const readBody = z.object({ seq: z.number().int().min(0).optional() }).strict();
export const reportBody = z.object({ reason: z.enum(REPORT_REASONS), details: z.string().trim().max(500).optional() }).strict();
export const reportsQuery = z.object({ ...pageQuery, status: z.enum(['open', 'resolved', 'dismissed']).optional() });
export const resolveBody = z.object({ status: z.enum(['resolved', 'dismissed']), note: z.string().trim().max(500).optional() }).strict();
export const searchQuery = z.object({ q: z.string().trim().min(2).max(100), conversationId: objectId.optional(), ...pageQuery });
export const directoryQuery = z.object({ q: z.string().trim().max(100).optional(), eventId: objectId.optional(), limit: z.coerce.number().int().min(1).max(50).default(20) });
export const presenceQuery = z.object({ userIds: z.string().regex(/^[a-fA-F0-9]{24}(,[a-fA-F0-9]{24}){0,49}$/, 'Provide up to 50 comma-separated user ids') });
export const eventParam = z.object({ eventId: objectId });
export const attachmentParams = z.object({ id: objectId });
export const downloadQuery = z.object({ inline: z.enum(['0', '1']).optional() });
