import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import type { Limiters } from '../../middleware/rateLimit';
import { authenticate } from '../../middleware/authenticate';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { buildMeta, ok } from '../../utils/response';
import { objectId } from '../../utils/validation';
import { Errors } from '../../utils/errors';
import { Notification } from '../../models';
import { getPreferences, updatePreferences } from './preferences.service';
import { listQuery, preferencesPatch, readAllQuery } from './notifications.validation';

/** In-app notification centre. Every query is pinned to the caller's own user id; there is no way to read anyone else's. */
export function notificationRoutes(limiters: Limiters) {
  const r = Router();
  r.use(authenticate, limiters.attendance);

  r.get('/', validate({ query: listQuery }), asyncHandler(async (req, res) => {
    const { page, limit, unread, category } = req.query as any;
    const userId = req.auth!.userId;
    const filter = { userId, ...(unread === 'true' ? { readAt: null } : {}), ...(category ? { category } : {}) };
    const [items, total, byCategory] = await Promise.all([
      Notification.find(filter).sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit),
      Notification.countDocuments(filter),
      Notification.aggregate([{ $match: { userId: new mongoose.Types.ObjectId(userId), readAt: null } }, { $group: { _id: '$category', n: { $sum: 1 } } }]),
    ]);
    const unreadByCategory: Record<string, number> = {};
    let unreadTotal = 0;
    for (const g of byCategory) { unreadByCategory[g._id ?? 'system'] = g.n; unreadTotal += g.n; }
    res.json({ success: true, data: items.map((n) => n.toJSON()), meta: buildMeta(page, limit, total), summary: { unread: unreadTotal, ...Object.fromEntries(Object.entries(unreadByCategory).map(([k, v]) => [`unread_${k}`, v])) } });
  }));

  r.get('/preferences', asyncHandler(async (req, res) => ok(res, await getPreferences(req.auth!.userId))));
  r.patch('/preferences', validate({ body: preferencesPatch }), asyncHandler(async (req, res) => ok(res, await updatePreferences(req.auth!.userId, req.body))));

  r.post('/read-all', validate({ query: readAllQuery }), asyncHandler(async (req, res) => {
    const { category } = req.query as any;
    const out = await Notification.updateMany({ userId: req.auth!.userId, readAt: null, ...(category ? { category } : {}) }, { $set: { readAt: new Date() }, $unset: { groupKey: 1 } });
    ok(res, { updated: out.modifiedCount });
  }));

  r.post('/:id/read', validate({ params: z.object({ id: objectId }) }), asyncHandler(async (req, res) => {
    const n = await Notification.findOneAndUpdate({ _id: req.params.id, userId: req.auth!.userId }, { $set: { readAt: new Date() }, $unset: { groupKey: 1 } } /* releasing the coalescing key makes the next event start a fresh unread row */, { new: true });
    if (!n) throw Errors.notFound();
    ok(res, n.toJSON());
  }));
  return r;
}
