import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { jsonOptions, ref } from './helpers';

/** An attendance session of an event (e.g. "Day 1 - Morning"). Not an authentication session. */
const sessionSchema = new Schema(
  {
    collegeId: ref('College', { required: true }),
    eventId: ref('Event', { required: true }),
    title: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    status: { type: String, enum: ['scheduled', 'open', 'closed'], default: 'scheduled' },
    /** Optional per-session overrides; anything left empty falls back to the event's attendance settings. */
    checkInOpensAt: { type: Date },
    checkInClosesAt: { type: Date },
    lateThresholdMinutes: { type: Number, min: 0, max: 600 },
    checkOutOpensAt: { type: Date },
    checkOutClosesAt: { type: Date },
    /** 1-based day of a multi-day event (derived from the start date). */
    dayNumber: { type: Number, min: 1 },
    /** The implicit session of events that never defined any. A partial unique index keeps it single even under races. */
    isDefault: { type: Boolean, default: false },
    /** RESERVED for a future self-service kiosk QR. Slice 4 uses per-registration passes (see QrCredential) and leaves these unused. */
    checkInTokenHash: { type: String, select: false },
    checkInTokenExpiresAt: { type: Date },
    checkInTokenVersion: { type: Number, default: 0 },
    createdBy: ref('User', { required: true }),
  },
  { timestamps: true, toJSON: jsonOptions(['checkInTokenHash']) },
);

sessionSchema.index({ eventId: 1, startAt: 1 });
sessionSchema.index({ collegeId: 1, eventId: 1 });
sessionSchema.index({ eventId: 1, isDefault: 1 }, { unique: true, partialFilterExpression: { isDefault: true } });

export type SessionAttrs = InferSchemaType<typeof sessionSchema>;
export type SessionDoc = HydratedDocument<SessionAttrs>;
export const EventSession = model('EventSession', sessionSchema, 'sessions');
