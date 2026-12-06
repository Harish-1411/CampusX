import { Router } from 'express';
import { PERMISSIONS } from '@campusx/shared';
import type { Limiters } from '../../middleware/rateLimit';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { created, ok } from '../../utils/response';
import * as s from './colleges.service';
import * as v from './colleges.validation';

export function collegeRoutes(limiters: Limiters) {
  const r = Router();

  // ---- public ---------------------------------------------------------
  r.post(
    '/apply',
    limiters.register,
    validate({ body: v.applySchema }),
    asyncHandler(async (req, res) => {
      const { college } = await s.applyForCollege(req.body, req);
      created(res, { id: college.id, name: college.name, status: college.status, message: 'Application received. A platform administrator will review it.' });
    }),
  );

  r.get(
    '/public',
    validate({ query: v.publicCollegesQuery }),
    asyncHandler(async (req, res) => {
      const { items, meta } = await s.listPublicColleges(req.query as any);
      ok(res, items, 200, meta);
    }),
  );

  // ---- platform administration ---------------------------------------
  r.get(
    '/',
    authenticate,
    requirePermission(PERMISSIONS.COLLEGE_READ_ALL),
    validate({ query: v.listCollegesQuery }),
    asyncHandler(async (req, res) => {
      const { items, meta } = await s.listColleges(req.query as any);
      ok(res, items, 200, meta);
    }),
  );

  for (const action of ['approve', 'reject', 'suspend', 'reactivate'] as const) {
    r.post(
      `/:id/${action}`,
      authenticate,
      requirePermission(PERMISSIONS.COLLEGE_REVIEW),
      validate({ params: v.idParam, body: v.reviewSchema }),
      asyncHandler(async (req, res) => {
        ok(res, await s.reviewCollege(req.auth!, req.params.id!, action, req.body.reason, req));
      }),
    );
  }

  // ---- tenant-scoped ---------------------------------------------------
  r.get(
    '/:id',
    authenticate,
    validate({ params: v.idParam }),
    asyncHandler(async (req, res) => ok(res, await s.getCollege(req.auth!, req.params.id!))),
  );

  r.patch(
    '/:id',
    authenticate,
    requirePermission(PERMISSIONS.COLLEGE_UPDATE_OWN),
    validate({ params: v.idParam, body: v.updateCollegeSchema }),
    asyncHandler(async (req, res) => ok(res, await s.updateCollege(req.auth!, req.params.id!, req.body, req))),
  );

  return r;
}
