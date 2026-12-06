import { Router } from 'express';
import mongoose from 'mongoose';
import { PERMISSIONS } from '@campusx/shared';
import { College, Department, Event, Registration, User, AuditLog } from '../../models';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/rbac';
import { asyncHandler } from '../../utils/asyncHandler';
import { ok } from '../../utils/response';
import { scopeFilter } from '../../utils/tenant';

export const statsRoutes = Router();
statsRoutes.use(authenticate);

const countByRole = async (filter: Record<string, unknown>) => {
  const rows = await User.aggregate([{ $match: filter }, { $group: { _id: '$role', count: { $sum: 1 } } }]);
  return Object.fromEntries(rows.map((r) => [r._id, r.count])) as Record<string, number>;
};

/** Real, database-backed overview numbers. Platform admins see platform totals; college admins see their tenant only. */
statsRoutes.get(
  '/overview',
  requirePermission(PERMISSIONS.STATS_PLATFORM, PERMISSIONS.STATS_COLLEGE, PERMISSIONS.STATS_ORGANIZER),
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const since = new Date(Date.now() - 7 * 86_400_000);

    if (auth.role === 'super_admin') {
      const [byStatus, usersByRole, auditEvents7d] = await Promise.all([
        College.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
        countByRole({}),
        AuditLog.countDocuments({ createdAt: { $gte: since } }),
      ]);
      const colleges = Object.fromEntries(byStatus.map((r) => [r._id, r.count])) as Record<string, number>;
      return ok(res, {
        scope: 'platform',
        colleges: { total: Object.values(colleges).reduce((a, b) => a + b, 0), ...colleges },
        users: { total: Object.values(usersByRole).reduce((a, b) => a + b, 0), byRole: usersByRole },
        auditEvents7d,
      });
    }

    if (auth.role === 'organizer') {
      // aggregate() does not cast ids like find() does, so build real ObjectIds here.
      const me = new mongoose.Types.ObjectId(auth.userId);
      const mine = scopeFilter(auth, { $or: [{ createdBy: me }, { organizerIds: me }] });
      const [byStatus, upcoming] = await Promise.all([
        Event.aggregate([{ $match: mine }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
        Event.find({ ...mine, status: { $in: ['published', 'registration_open', 'ongoing'] }, endAt: { $gte: new Date() } }).sort({ startAt: 1 }).limit(5).select('title slug status startAt capacity confirmedCount waitlistCount'),
      ]);
      const ids = (await Event.find(mine).select('_id')).map((e) => e._id);
      const regs = await Registration.aggregate([{ $match: { eventId: { $in: ids } } }, { $group: { _id: '$status', n: { $sum: 1 } } }]);
      const events = Object.fromEntries(byStatus.map((r) => [r._id, r.n])) as Record<string, number>;
      return ok(res, {
        scope: 'organizer',
        events: { total: Object.values(events).reduce((a, b) => a + b, 0), byStatus: events },
        registrations: Object.fromEntries(regs.map((r) => [r._id, r.n])),
        upcoming: upcoming.map((e) => e.toJSON()),
      });
    }

    const userScope = scopeFilter(auth, {});
    const [eventsByStatus, usersByRole, departments, activeDepartments, auditEvents7d] = await Promise.all([
      Event.aggregate([{ $match: scopeFilter(auth, {}) }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
      countByRole(userScope as any),
      Department.countDocuments(scopeFilter(auth, {})),
      Department.countDocuments(scopeFilter(auth, { isActive: true })),
      AuditLog.countDocuments(scopeFilter(auth, { createdAt: { $gte: since } })),
    ]);
    ok(res, {
      scope: 'college',
      events: { total: eventsByStatus.reduce((a, r) => a + r.n, 0), byStatus: Object.fromEntries(eventsByStatus.map((r) => [r._id, r.n])) },
      users: { total: Object.values(usersByRole).reduce((a, b) => a + b, 0), byRole: usersByRole },
      departments: { total: departments, active: activeDepartments },
      auditEvents7d,
    });
  }),
);
