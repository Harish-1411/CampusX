import { Router } from 'express';
import { PERMISSIONS } from '@campusx/shared';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { created, ok } from '../../utils/response';
import * as s from './users.service';
import * as v from './users.validation';

export const userRoutes = Router();
userRoutes.use(authenticate);

// `/me` must be declared before `/:id`
userRoutes.patch(
  '/me',
  validate({ body: v.updateProfileSchema }),
  asyncHandler(async (req, res) => ok(res, await s.updateOwnProfile(req.auth!, req.body, req))),
);

userRoutes.get(
  '/',
  requirePermission(PERMISSIONS.USER_READ),
  validate({ query: v.listUsersQuery }),
  asyncHandler(async (req, res) => {
    const { items, meta } = await s.listUsers(req.auth!, req.query as any);
    ok(res, items, 200, meta);
  }),
);

userRoutes.post(
  '/',
  requirePermission(PERMISSIONS.USER_MANAGE),
  validate({ body: v.createUserSchema }),
  asyncHandler(async (req, res) => created(res, await s.createUser(req.auth!, req.body, req))),
);

userRoutes.get(
  '/:id',
  requirePermission(PERMISSIONS.USER_READ),
  validate({ params: v.idParam }),
  asyncHandler(async (req, res) => ok(res, await s.getUser(req.auth!, req.params.id!))),
);

userRoutes.patch(
  '/:id',
  requirePermission(PERMISSIONS.USER_MANAGE),
  validate({ params: v.idParam, body: v.adminUpdateUserSchema }),
  asyncHandler(async (req, res) => ok(res, await s.adminUpdateUser(req.auth!, req.params.id!, req.body, req))),
);

userRoutes.patch(
  '/:id/role',
  requirePermission(PERMISSIONS.USER_MANAGE),
  validate({ params: v.idParam, body: v.changeRoleSchema }),
  asyncHandler(async (req, res) => ok(res, await s.changeRole(req.auth!, req.params.id!, req.body.role, req))),
);

userRoutes.post(
  '/:id/suspend',
  requirePermission(PERMISSIONS.USER_MANAGE),
  validate({ params: v.idParam, body: v.statusReasonSchema }),
  asyncHandler(async (req, res) => ok(res, await s.suspendUser(req.auth!, req.params.id!, req.body.reason, req))),
);

userRoutes.post(
  '/:id/reactivate',
  requirePermission(PERMISSIONS.USER_MANAGE),
  validate({ params: v.idParam }),
  asyncHandler(async (req, res) => ok(res, await s.reactivateUser(req.auth!, req.params.id!, req))),
);
