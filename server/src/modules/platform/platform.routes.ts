import { Router } from 'express';
import { PERMISSIONS } from '@campusx/shared';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { created, ok } from '../../utils/response';
import * as s from './platform.service';
import * as v from './platform.validation';

/** Platform administrators only. Every handler returns counts and configuration — never a tenant's students' content, chats, resumes or AI conversations. */
export const platformRoutes = Router();
platformRoutes.use(authenticate, requirePermission(PERMISSIONS.TENANT_MANAGE));

platformRoutes.get('/overview', asyncHandler(async (_req, res) => ok(res, await s.platformOverview())));
platformRoutes.get('/tenants', validate({ query: v.tenantsQuery }), asyncHandler(async (req, res) => { const r = await s.listTenants(req.query as any); ok(res, r.items, 200, r.meta); }));
platformRoutes.post('/tenants', validate({ body: v.onboardSchema }), asyncHandler(async (req, res) => created(res, await s.onboardTenant(req.auth!, req.body, req))));
platformRoutes.get('/tenants/:id', validate({ params: v.idParam }), asyncHandler(async (req, res) => ok(res, await s.getTenant(req.params.id!))));
platformRoutes.patch('/tenants/:id/config', validate({ params: v.idParam, body: v.configSchema }), asyncHandler(async (req, res) => ok(res, await s.configureTenant(req.auth!, req.params.id!, req.body, req))));
