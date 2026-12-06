import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { jsonOptions, ref } from './helpers';

const registrationSchema = new Schema(
  {
    /** Owning (organising) college = tenant of this record. */
    collegeId: ref('College', { required: true }),
    eventId: ref('Event', { required: true }),
    userId: ref('User', { required: true }),
    /** College of the registrant (null for external students). */
    participantCollegeId: ref('College', { default: null }),
    teamId: ref('Team', { default: null }),
    status: { type: String, enum: ['confirmed', 'waitlisted', 'cancelled', 'rejected'], required: true },
    waitlistPosition: { type: Number, min: 1 },
    registeredAt: { type: Date, default: Date.now },
    cancelledAt: { type: Date },
    cancellationReason: { type: String, maxlength: 300 },
  },
  { timestamps: true, toJSON: jsonOptions() },
);

// One registration document per (event, user): duplicates are impossible. Re-registering reuses the document.
registrationSchema.index({ eventId: 1, userId: 1 }, { unique: true });
registrationSchema.index({ eventId: 1, status: 1, registeredAt: 1 });
registrationSchema.index({ userId: 1, status: 1 });
registrationSchema.index({ collegeId: 1, eventId: 1 });
registrationSchema.index({ teamId: 1 });
// Slice 8: registrations made in a period, per college and platform-wide (analytics, platform overview).
registrationSchema.index({ collegeId: 1, registeredAt: -1 });
registrationSchema.index({ registeredAt: -1 });

export type RegistrationAttrs = InferSchemaType<typeof registrationSchema>;
export type RegistrationDoc = HydratedDocument<RegistrationAttrs>;
export const Registration = model('Registration', registrationSchema);
