import { Schema } from 'mongoose';

/** Reference to another collection. */
export const ref = (to: string, extra: Record<string, unknown> = {}) => ({
  type: Schema.Types.ObjectId,
  ref: to,
  ...extra,
});

/** Shared JSON serialisation: `_id` -> `id`, drop version key and any private fields. */
export const jsonOptions = (privateFields: string[] = []) => ({
  virtuals: false,
  versionKey: false,
  transform(_doc: unknown, ret: Record<string, any>) {
    ret.id = String(ret._id);
    delete ret._id;
    delete ret.__v;
    for (const f of privateFields) delete ret[f];
    return ret;
  },
});
