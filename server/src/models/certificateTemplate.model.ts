import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { ISSUABLE_CERTIFICATE_TYPES } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

/** Per-event certificate design and eligibility rules. One document per (event, type); absent = built-in defaults. */
const schema = new Schema(
  {
    collegeId: ref('College', { required: true }),
    eventId: ref('Event', { required: true }),
    type: { type: String, enum: ISSUABLE_CERTIFICATE_TYPES, required: true },
    /** Disabled templates cannot be issued from (existing certificates stay valid). */
    active: { type: Boolean, default: true },
    title: { type: String, required: true, trim: true, minlength: 3, maxlength: 100 },
    /** May contain {{recipient}}, {{event}}, {{college}}, {{date}}. */
    bodyText: { type: String, required: true, trim: true, minlength: 10, maxlength: 600 },
    footerText: { type: String, trim: true, maxlength: 200 },
    signatoryName: { type: String, trim: true, maxlength: 100 },
    signatoryTitle: { type: String, trim: true, maxlength: 100 },
    accentColor: { type: String, match: [/^#[0-9a-fA-F]{6}$/, 'Colour must look like #1d4ed8'], default: '#1d4ed8' },
    eligibility: {
      requireAttendance: { type: Boolean, default: true },
      minAttendancePercent: { type: Number, min: 0, max: 100, default: 0 },
      minSessionsAttended: { type: Number, min: 0, max: 100, default: 1 },
      includeLate: { type: Boolean, default: true },
    },
    /** Issue to every eligible student automatically when the event is marked completed. */
    autoIssue: { type: Boolean, default: false },
    updatedBy: ref('User', { default: null }),
  },
  { timestamps: true, toJSON: jsonOptions() },
);
schema.index({ eventId: 1, type: 1 }, { unique: true });
schema.index({ collegeId: 1, eventId: 1 });

export type CertificateTemplateAttrs = InferSchemaType<typeof schema>;
export type CertificateTemplateDoc = HydratedDocument<CertificateTemplateAttrs>;
export const CertificateTemplate = model('CertificateTemplate', schema);
