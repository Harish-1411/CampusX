import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { jsonOptions, ref } from './helpers';

/**
 * A per-registration QR pass. The QR carries an opaque token derived server-side (HMAC); only the token's
 * SHA-256 hash is stored here. The token is bound to exactly one (event, registration, user).
 */
const qrCredentialSchema = new Schema(
  {
    collegeId: ref('College', { required: true }),
    eventId: ref('Event', { required: true }),
    registrationId: ref('Registration', { required: true }),
    userId: ref('User', { required: true }),
    participantCollegeId: ref('College', { default: null }),
    /** Short human-friendly code for the manual fallback (e.g. 7K3M9QPD). Not a bearer credential. */
    passCode: { type: String, required: true, uppercase: true, minlength: 8, maxlength: 8 },
    tokenHash: { type: String, required: true, select: false },
    /** Hashes of tokens replaced by a regeneration, so scanning an old screenshot says "replaced" instead of "unknown". */
    retiredHashes: { type: [String], default: [], select: false },
    /** Bumped on regeneration; it is an input of the token derivation, so every bump kills the previous QR. */
    version: { type: Number, default: 1, min: 1 },
    status: { type: String, enum: ['active', 'revoked'], default: 'active' },
    validFrom: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    issuedBy: ref('User', { default: null }),
    regeneratedAt: { type: Date },
    revokedAt: { type: Date },
    /** Null when the system revoked it (registration cancelled/removed, event cancelled); a user id for organizer revocations. */
    revokedBy: ref('User', { default: null }),
    revokeReason: { type: String, maxlength: 200 },
    lastScannedAt: { type: Date },
  },
  { timestamps: true, toJSON: jsonOptions(['tokenHash', 'retiredHashes']) },
);

qrCredentialSchema.index({ tokenHash: 1 }, { unique: true });
qrCredentialSchema.index({ eventId: 1, registrationId: 1 }, { unique: true });
qrCredentialSchema.index({ eventId: 1, passCode: 1 }, { unique: true });
qrCredentialSchema.index({ eventId: 1, retiredHashes: 1 });
qrCredentialSchema.index({ userId: 1, eventId: 1 });
qrCredentialSchema.index({ collegeId: 1, eventId: 1 });

export type QrCredentialAttrs = InferSchemaType<typeof qrCredentialSchema>;
export type QrCredentialDoc = HydratedDocument<QrCredentialAttrs>;
export const QrCredential = model('QrCredential', qrCredentialSchema);
