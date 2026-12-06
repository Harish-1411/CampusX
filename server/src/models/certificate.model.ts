import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { CERTIFICATE_STATUSES, GENERATION_STATUSES } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

const certificateSchema = new Schema(
  {
    collegeId: ref('College', { required: true }),
    eventId: ref('Event', { required: true }),
    userId: ref('User', { required: true }),
    resultId: ref('Result', { default: null }),
    certificateNumber: { type: String, required: true, trim: true },
    /** Random public code embedded in the verification QR/URL (not guessable from the number). */
    verificationCode: { type: String, required: true },
    type: { type: String, enum: ['participation', 'completion', 'winner', 'runner_up', 'merit', 'organizer', 'judge'], required: true },
    achievementTitle: { type: String, required: true, trim: true, maxlength: 150 },
    // Snapshots so a certificate stays truthful even if names change later.
    recipientName: { type: String, required: true },
    eventName: { type: String, required: true },
    collegeName: { type: String, required: true },
    signatoryName: { type: String },
    signatoryTitle: { type: String },
    issuedAt: { type: Date, default: Date.now },
    issuedBy: ref('User', { required: true }),
    /** Slice 7: the certificate text as issued (placeholders already filled in), so it never changes retroactively. */
    bodyText: { type: String, maxlength: 600 },
    accentColor: { type: String, maxlength: 9 },
    templateId: ref('CertificateTemplate', { default: null }),
    /** Slice 7: the verified facts the certificate rests on (never client-supplied). */
    basis: {
      attendedSessions: { type: Number, min: 0 }, totalSessions: { type: Number, min: 0 }, attendancePercent: { type: Number, min: 0, max: 100 },
      requireAttendance: { type: Boolean },
    },
    /** Slice 7: PDF generation state. The PDF itself is rendered from the snapshot above on demand and is never stored on disk. */
    generation: {
      status: { type: String, enum: GENERATION_STATUSES, default: 'pending' },
      attempts: { type: Number, default: 0, min: 0 },
      generatedAt: { type: Date },
      byteLength: { type: Number, min: 0 },
      sha256: { type: String, maxlength: 64 },
      error: { type: String, maxlength: 200 },
    },
    status: { type: String, enum: CERTIFICATE_STATUSES, default: 'valid' },
    revokedAt: { type: Date },
    revokedBy: ref('User', { default: null }),
    revokeReason: { type: String, maxlength: 300 },
    version: { type: Number, default: 1, min: 1 },
    supersedes: ref('Certificate', { default: null }),
    history: {
      type: [new Schema({ action: { type: String, required: true }, by: ref('User'), at: { type: Date, default: Date.now }, note: String }, { _id: false })],
      default: [],
    },
  },
  { timestamps: true, toJSON: jsonOptions() },
);

certificateSchema.index({ certificateNumber: 1 }, { unique: true });
certificateSchema.index({ verificationCode: 1 }, { unique: true });
// At most one *valid* certificate per recipient, event and type. Revoked ones may coexist with a reissue.
certificateSchema.index({ eventId: 1, userId: 1, type: 1 }, { unique: true, partialFilterExpression: { status: 'valid' } });
certificateSchema.index({ userId: 1, status: 1 });
certificateSchema.index({ collegeId: 1, eventId: 1 });
certificateSchema.index({ collegeId: 1, status: 1, issuedAt: -1 });
certificateSchema.index({ collegeId: 1, recipientName: 1 });
// Slice 8: issuance and revocation trends.
certificateSchema.index({ collegeId: 1, issuedAt: -1 });
certificateSchema.index({ issuedAt: -1 });
certificateSchema.index({ collegeId: 1, revokedAt: -1 }, { partialFilterExpression: { revokedAt: { $type: 'date' } } });

export type CertificateAttrs = InferSchemaType<typeof certificateSchema>;
export type CertificateDoc = HydratedDocument<CertificateAttrs>;
export const Certificate = model('Certificate', certificateSchema);
