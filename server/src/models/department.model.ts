import { Schema, model, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { jsonOptions, ref } from './helpers';

const departmentSchema = new Schema(
  {
    collegeId: ref('College', { required: true, index: true }),
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
    code: { type: String, required: true, uppercase: true, trim: true, match: [/^[A-Z0-9-]{2,12}$/, 'Code must be 2-12 letters, digits or hyphens'] },
    description: { type: String, trim: true, maxlength: 500 },
    hodUserId: ref('User', { default: null }),
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, toJSON: jsonOptions() },
);

departmentSchema.index({ collegeId: 1, code: 1 }, { unique: true });
departmentSchema.index({ collegeId: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

export type DepartmentAttrs = InferSchemaType<typeof departmentSchema>;
export type DepartmentDoc = HydratedDocument<DepartmentAttrs>;
export const Department = model('Department', departmentSchema);
