import { Router } from 'express';
import { PERMISSIONS } from '@campusx/shared';
import type { Limiters } from '../../middleware/rateLimit';
import { authenticate } from '../../middleware/authenticate';
import { requirePermission } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { created, ok } from '../../utils/response';
import { recordAudit } from '../audit/audit.service';
import { loadManaged } from '../events/events.service';
import * as v from './gamification.validation';
import * as rules from './rules.service';
import * as profile from './profile.service';
import * as board from './leaderboard.service';
import * as reports from './reports.service';
import { syncEvent, syncUser } from './sync.service';

const P = PERMISSIONS;

export function gamificationRoutes(limiters: Limiters) {
  const r = Router();
  r.use(authenticate, limiters.gamification);
  const student = requirePermission(P.GAMIFICATION_VIEW_OWN);
  const manage = requirePermission(P.GAMIFICATION_MANAGE);

  // ---- Student (strictly own data) ---------------------------------------------
  r.post('/me/refresh', student, asyncHandler(async (req, res) => ok(res, await syncUser(req.auth!.userId))));
  r.get('/me/profile', student, asyncHandler(async (req, res) => ok(res, await profile.myProfile(req.auth!))));
  r.get('/me/history', student, validate({ query: v.historyQuery }),
    asyncHandler(async (req, res) => { const d = await profile.myHistory(req.auth!, req.query as any); ok(res, d.items, 200, d.meta); }));
  r.patch('/me/settings', student, validate({ body: v.settingsBody }), asyncHandler(async (req, res) => ok(res, await profile.updateMySettings(req.auth!, req.body))));

  // ---- Rules & badges (everyone in a college may READ how points work; only admins change it) --------------
  r.get('/rules', requirePermission(P.GAMIFICATION_VIEW_OWN, P.GAMIFICATION_MANAGE, P.LEADERBOARD_VIEW), asyncHandler(async (req, res) => ok(res, await rules.listRules(req.auth!))));
  r.patch('/rules/:key', manage, validate({ params: v.ruleParam, body: v.ruleBody }), asyncHandler(async (req, res) => ok(res, await rules.updateRule(req.auth!, req.params.key as any, req.body, req))));
  r.get('/badges', requirePermission(P.GAMIFICATION_VIEW_OWN, P.GAMIFICATION_MANAGE), validate({ query: v.badgeListQuery }),
    asyncHandler(async (req, res) => ok(res, await rules.listBadges(req.auth!, { all: (req.query as any).all }))));
  r.post('/badges', manage, validate({ body: v.badgeCreate }), asyncHandler(async (req, res) => created(res, await rules.createBadge(req.auth!, req.body, req))));
  r.patch('/badges/:id', manage, validate({ params: v.idParam, body: v.badgeUpdate }), asyncHandler(async (req, res) => ok(res, await rules.updateBadge(req.auth!, req.params.id!, req.body, req))));

  // ---- Admin reporting -----------------------------------------------------------
  r.get('/awards', manage, validate({ query: v.awardsQuery }), asyncHandler(async (req, res) => { const d = await reports.awardHistory(req.auth!, req.query as any); ok(res, d.items, 200, d.meta); }));
  r.get('/reports/summary', manage, asyncHandler(async (req, res) => ok(res, await reports.gamificationReport(req.auth!))));

  // ---- Backfill for one event (organisers of that event and college admins) ---------
  r.post('/events/:eventId/sync', requirePermission(P.CERTIFICATE_MANAGE), validate({ params: v.eventParam }), asyncHandler(async (req, res) => {
    const event = await loadManaged(req.auth!, req.params.eventId!);
    const summary = await syncEvent(event.id);
    await recordAudit({ req, collegeId: String(event.collegeId), action: 'gamification.event.sync', entityType: 'Event', entityId: event.id, metadata: { awarded: summary.awarded, points: summary.points } });
    ok(res, summary);
  }));

  // ---- Leaderboards ---------------------------------------------------------------
  r.get('/leaderboard', requirePermission(P.LEADERBOARD_VIEW), validate({ query: v.boardQuery }),
    asyncHandler(async (req, res) => { const d = await board.leaderboard(req.auth!, req.query as any); res.json({ success: true, data: d.entries, meta: d.meta, me: d.me, period: d.period, label: d.label, privacyNote: d.privacyNote }); }));

  return r;
}
