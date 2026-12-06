import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { PARTICIPANT_ROLES } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

/** Membership + per-user conversation state (read position, mute, archive). Authorization starts here. */
const participantSchema = new Schema(
  {
    conversationId: ref('Conversation', { required: true }),
    userId: ref('User', { required: true }),
    collegeId: ref('College', { default: null }),
    role: { type: String, enum: PARTICIPANT_ROLES, default: 'member' },
    status: { type: String, enum: ['active', 'left', 'removed'], default: 'active' },
    joinedAt: { type: Date, default: Date.now },
    /** Messages up to this seq were already in the conversation when the user joined: they never count as unread. */
    joinedSeq: { type: Number, default: 0 },
    lastReadSeq: { type: Number, default: 0 },
    /** What other people may see as "read" (stays behind lastReadSeq when the user disabled read receipts). */
    lastReceiptSeq: { type: Number, default: 0 },
    lastDeliveredSeq: { type: Number, default: 0 },
    lastReadAt: { type: Date },
    /** Personal notification mute. */
    mutedUntil: { type: Date, default: null },
    archived: { type: Boolean, default: false },
    /** Moderation mute: the member can read but not post until this time. */
    silencedUntil: { type: Date, default: null },
    removedBy: ref('User', { default: null }),
  },
  { timestamps: true, toJSON: jsonOptions() },
);

participantSchema.index({ conversationId: 1, userId: 1 }, { unique: true });
participantSchema.index({ userId: 1, status: 1, archived: 1 });
participantSchema.index({ conversationId: 1, status: 1, role: 1 });

export type ParticipantAttrs = InferSchemaType<typeof participantSchema>;
export type ParticipantDoc = HydratedDocument<ParticipantAttrs>;
export const ConversationParticipant = model('ConversationParticipant', participantSchema);
