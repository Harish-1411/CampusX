import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { validate } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { reportQuery } from '../analytics/analytics.validation';
import { exportReport } from './reports.service';

export const reportRoutes = Router();
reportRoutes.use(authenticate);

/** One endpoint, one report type per request; authorization is decided per type inside the service. Every export is audited. */
reportRoutes.get('/export', validate({ query: reportQuery }), asyncHandler(async (req, res) => {
  const q = req.query as any;
  const r = await exportReport(req.auth!, q.type, q, req);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${r.filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`);
  res.setHeader('X-Export-Rows', String(r.rows));
  res.setHeader('X-Export-Truncated', String(r.truncated));
  res.setHeader('Cache-Control', 'no-store');
  res.send(r.csv);
}));
