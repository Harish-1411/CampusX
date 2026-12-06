import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { COLLEGE_STATUSES, COLLEGE_TYPES } from '@campusx/shared';
import { jsonOptions, ref } from './helpers';

const collegeSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 3, maxlength: 150 },
    code: { type: String, required: true, uppercase: true, trim: true, match: [/^[A-Z0-9-]{2,12}$/, 'Code must be 2-12 letters, digits or hyphens'] },
    type: { type: String, enum: COLLEGE_TYPES, default: 'engineering' },
    emailDomain: { type: String, trim: true, lowercase: true, maxlength: 100 },
    website: { type: String, trim: true, maxlength: 300 },
    logoUrl: { type: String, trim: true, maxlength: 500 },
    address: {
      line1: { type: String, trim: true, maxlength: 200 },
      city: { type: String, trim: true, maxlength: 80 },
      state: { type: String, trim: true, maxlength: 80 },
      country: { type: String, trim: true, maxlength: 80, default: 'India' },
      postalCode: { type: String, trim: true, maxlength: 12 },
    },
    contactEmail: { type: String, trim: true, lowercase: true, maxlength: 254 },
    contactPhone: { type: String, trim: true, maxlength: 20 },
    /** Printed on certificates. */
    signatoryName: { type: String, trim: true, maxlength: 100 },
    signatoryTitle: { type: String, trim: true, maxlength: 100 },

    status: { type: String, enum: COLLEGE_STATUSES, default: 'pending' },
    statusReason: { type: String, trim: true, maxlength: 500 },
    reviewedBy: ref('User', { default: null }),
    reviewedAt: { type: Date },
    adminUserId: ref('User', { default: null }),
  },
  { timestamps: true, toJSON: jsonOptions() },
);

collegeSchema.index({ code: 1 }, { unique: true });
collegeSchema.index({ name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });
collegeSchema.index({ status: 1, createdAt: -1 });
collegeSchema.index({ 'address.city': 1 });

export type CollegeAttrs = InferSchemaType<typeof collegeSchema>;
export type CollegeDoc = HydratedDocument<CollegeAttrs>;
export const College = model('College', collegeSchema);
