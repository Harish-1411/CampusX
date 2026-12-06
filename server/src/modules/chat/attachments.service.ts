import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { CHAT_UPLOAD_RULES } from '@campusx/shared';
import { MessageAttachment } from '../../models';
import type { AuthContext } from '../../types/auth';
import { AppError, Errors } from '../../utils/errors';
import { canPost, loadConversation } from './chat.access';
import { detectMime, extensionOf, kindOfMime, maxBytesFor } from './chat.files';
import { safeFileName } from './chat.sanitize';
import { chatStorage } from './chat.storage';

/**
 * Stores one uploaded file for a conversation. Validation is by CONTENT: magic bytes, extension agreement and a
 * per-type size cap. The file stays "pending" (invisible to everyone else) until the sender attaches it to a message.
 */
export async function uploadAttachment(auth: AuthContext, conversationId: string, file: { name: string | undefined; data: Buffer }) {
  const access = await loadConversation(auth, conversationId);
  if (!canPost(access.level)) throw Errors.forbidden('You cannot post files in this conversation');
  if (!Buffer.isBuffer(file.data) || file.data.length === 0) throw Errors.badRequest('No file was received');
  const name = safeFileName(file.name);
  if (!extensionOf(name)) throw Errors.badRequest('The file needs an extension such as .png or .pdf');
  const mime = detectMime(file.data, name);
  if (!mime) throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'This file type is not allowed, or the file does not match its extension. Allowed: images (PNG, JPEG, WebP, GIF), PDF, Word, PowerPoint, Excel, text and CSV.');
  const max = maxBytesFor(mime);
  if (file.data.length > max) throw new AppError(413, 'FILE_TOO_LARGE', `${kindOfMime(mime) === 'image' ? 'Images' : 'Documents'} can be at most ${Math.round(max / 1048576)} MB`);

  const storageKey = await chatStorage.put(file.data);
  const doc = await MessageAttachment.create({
    conversationId: access.conv._id, collegeId: access.conv.collegeId ?? null, uploaderId: auth.userId, originalName: name, mimeType: mime, size: file.data.length,
    kind: kindOfMime(mime), sha256: crypto.createHash('sha256').update(file.data).digest('hex'), storageKey, status: 'pending',
  });
  return doc.toJSON();
}

/** Access to the bytes = access to the conversation. Pending files are visible to their uploader only. */
export async function authorizeDownload(auth: AuthContext, attachmentId: string) {
  if (!mongoose.isValidObjectId(attachmentId)) throw Errors.notFound();
  const att = await MessageAttachment.findById(attachmentId);
  if (!att || att.status === 'deleted') throw Errors.notFound();
  await loadConversation(auth, String(att.conversationId)); // tenant + eligibility (404 otherwise)
  if (att.status === 'pending' && String(att.uploaderId) !== auth.userId) throw Errors.notFound();
  if (!(await chatStorage.exists(att.storageKey))) throw Errors.notFound();
  return att;
}

/** Removes uploads that were never attached to a message (abandoned composers). */
export async function purgeOrphanedUploads(olderThanMs = 24 * 3_600_000): Promise<number> {
  const stale = await MessageAttachment.find({ status: 'pending', createdAt: { $lt: new Date(Date.now() - olderThanMs) } }).limit(500).select('storageKey');
  await Promise.all(stale.map((a) => chatStorage.remove(a.storageKey)));
  if (stale.length) await MessageAttachment.deleteMany({ _id: { $in: stale.map((a) => a._id) } });
  return stale.length;
}

export const MAX_BODY_BYTES = Math.max(CHAT_UPLOAD_RULES.image.maxBytes, CHAT_UPLOAD_RULES.document.maxBytes);
