import { Router } from 'express';
import { PERMISSIONS } from '@campusx/shared';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { ok } from '../../utils/response';
import * as s from './analytics.service';
import * as v from './analytics.validation';

/** Read-only. Nothing here writes to a source collection. */
export const analyticsRoutes = Router();
analyticsRoutes.use(authenticate);

const admin = requirePermission(PERMISSIONS.ANALYTICS_COLLEGE, PERMISSIONS.ANALYTICS_PLATFORM);

analyticsRoutes.get('/me', requirePermission(PERMISSIONS.ANALYTICS_OWN), validate({ query: v.meQuery }), asyncHandler(async (req, res) => ok(res, await s.getMyAnalytics(req.auth!, req.query as any))));
analyticsRoutes.get('/summary', admin, validate({ query: v.analyticsQuery }), asyncHandler(async (req, res) => ok(res, await s.getSummary(req.auth!, req.query as any))));
analyticsRoutes.get('/sections/:section', admin, validate({ params: v.sectionParam, query: v.analyticsQuery }), asyncHandler(async (req, res) => ok(res, await s.getSection(req.auth!, req.params.section as any, req.query as any))));
analyticsRoutes.get('/events', admin, validate({ query: v.eventTableQuery }), asyncHandler(async (req, res) => { const r = await s.getEventTable(req.auth!, req.query as any); res.json({ success: true, data: r.items, meta: r.meta, range: r.range, scope: r.scope }); }));
analyticsRoutes.get('/events/:id', admin, validate({ params: v.eventIdParam }), asyncHandler(async (req, res) => ok(res, await s.getEventDrilldown(req.auth!, req.params.id!))));
analyticsRoutes.get('/colleges', requirePermission(PERMISSIONS.ANALYTICS_PLATFORM), validate({ query: v.collegesQuery }), asyncHandler(async (req, res) => { const r = await s.getCollegeBreakdown(req.query as any); res.json({ success: true, data: r.items, meta: r.meta, range: r.range }); }));
