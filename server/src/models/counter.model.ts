import { Schema, model } from 'mongoose';

/** Generic atomic sequence (e.g. certificate numbers). Incremented with a single findOneAndUpdate, so it never repeats. */
const schema = new Schema({ _id: { type: String, required: true }, seq: { type: Number, default: 0 } }, { versionKey: false });

export const Counter = model('Counter', schema);

/** Next value of the named sequence (1, 2, 3, ...). Safe under any concurrency; gaps are possible, repeats are not. */
export async function nextSequence(key: string): Promise<number> {
  for (let attempt = 0; ; attempt++) {
    try {
      const doc = await Counter.findOneAndUpdate({ _id: key }, { $inc: { seq: 1 } }, { upsert: true, new: true });
      return doc!.seq;
    } catch (err: any) {
      // Two first-ever callers can race on the upsert: one loses with a duplicate key and simply retries as an update.
      if (err?.code !== 11000 || attempt >= 3) throw err;
    }
  }
}
