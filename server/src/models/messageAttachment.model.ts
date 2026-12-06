import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { jsonOptions, ref } from './helpers';

/** File metadata. The bytes live in the chat storage under an unguessable `storageKey`; the key is never sent to clients. */
const attachmentSchema = new Schema(
  {
    conversationId: ref('Conversation', { required: true }),
    collegeId: ref('College', { default: null }),
    uploaderId: ref('User', { required: true }),
    messageId: ref('Message', { default: null }),
    originalName: { type: String, required: true, maxlength: 200 },
    mimeType: { type: String, required: true, maxlength: 120 },
    size: { type: Number, required: true, min: 0 },
    kind: { type: String, enum: ['image', 'document'], required: true },
    sha256: { type: String, maxlength: 64 },
    storageKey: { type: String, required: true, maxlength: 120 },
    /** pending = uploaded but not yet sent in a message (purged after 24h); attached = part of a message; deleted = bytes removed. */
    status: { type: String, enum: ['pending', 'attached', 'deleted'], default: 'pending' },
  },
  { timestamps: true, toJSON: jsonOptions(['storageKey', 'sha256', 'collegeId']) },
);

attachmentSchema.index({ messageId: 1 });
attachmentSchema.index({ conversationId: 1, status: 1, createdAt: -1 });
attachmentSchema.index({ status: 1, createdAt: 1 });
attachmentSchema.index({ storageKey: 1 }, { unique: true });

export type AttachmentAttrs = InferSchemaType<typeof attachmentSchema>;
export type AttachmentDoc = HydratedDocument<AttachmentAttrs>;
export const MessageAttachment = model('MessageAttachment', attachmentSchema);
