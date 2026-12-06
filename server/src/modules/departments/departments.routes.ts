import { Router } from 'express';
import { PERMISSIONS } from '@campusx/shared';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { created, ok } from '../../utils/response';
import * as s from './departments.service';
import * as v from './departments.validation';

export const departmentRoutes = Router();
departmentRoutes.use(authenticate);

departmentRoutes.get(
  '/',
  requirePermission(PERMISSIONS.DEPARTMENT_READ),
  validate({ query: v.listDepartmentsQuery }),
  asyncHandler(async (req, res) => {
    const { items, meta } = await s.listDepartments(req.auth!, req.query as any);
    ok(res, items, 200, meta);
  }),
);

departmentRoutes.post(
  '/',
  requirePermission(PERMISSIONS.DEPARTMENT_MANAGE),
  validate({ body: v.createDepartmentSchema }),
  asyncHandler(async (req, res) => created(res, await s.createDepartment(req.auth!, req.body, req))),
);

departmentRoutes.get(
  '/:id',
  requirePermission(PERMISSIONS.DEPARTMENT_READ),
  validate({ params: v.idParam }),
  asyncHandler(async (req, res) => ok(res, await s.getDepartment(req.auth!, req.params.id!))),
);

departmentRoutes.patch(
  '/:id',
  requirePermission(PERMISSIONS.DEPARTMENT_MANAGE),
  validate({ params: v.idParam, body: v.updateDepartmentSchema }),
  asyncHandler(async (req, res) => ok(res, await s.updateDepartment(req.auth!, req.params.id!, req.body, req))),
);

departmentRoutes.delete(
  '/:id',
  requirePermission(PERMISSIONS.DEPARTMENT_MANAGE),
  validate({ params: v.idParam }),
  asyncHandler(async (req, res) => ok(res, await s.archiveDepartment(req.auth!, req.params.id!, req))),
);
