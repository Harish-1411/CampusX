import mongoose, { type Model } from 'mongoose';
import type { AuthContext } from '../../types/auth';
import { Errors } from '../../utils/errors';

export const oid = (id: string) => new mongoose.Types.ObjectId(id);

/**
 * Ownership filter used by EVERY query on AI data. It pins the student AND the college they belonged to when the data was
 * created, so a different student, or the same account moved to another college, can never read it. Foreign ids and
 * non-ids both produce an indistinguishable 404, so ids cannot be probed.
 */
export const owned = (auth: Pick<AuthContext, 'userId' | 'collegeId'>, extra: Record<string, unknown> = {}) => ({
  userId: oid(auth.userId), collegeId: auth.collegeId ? oid(auth.collegeId) : null, ...extra,
});

export const ownerFields = (auth: Pick<AuthContext, 'userId' | 'collegeId'>) => ({ userId: oid(auth.userId), collegeId: auth.collegeId ? oid(auth.collegeId) : null });

export async function loadOwned<T>(model: Model<T>, auth: Pick<AuthContext, 'userId' | 'collegeId'>, id: string, select?: string) {
  if (!mongoose.isValidObjectId(id)) throw Errors.notFound();
  const q = model.findOne(owned(auth, { _id: oid(id) }) as any);
  if (select) q.select(select);
  const doc = await q;
  if (!doc) throw Errors.notFound();
  return doc;
}
