import { Router } from 'express';
import type { Limiters } from './middleware/rateLimit';
import { isDatabaseReady } from './config/db';
import { authRoutes } from './modules/auth/auth.routes';
import { collegeRoutes } from './modules/colleges/colleges.routes';
import { departmentRoutes } from './modules/departments/departments.routes';
import { userRoutes } from './modules/users/users.routes';
import { auditRouter } from './modules/audit/audit.routes';
import { statsRoutes } from './modules/stats/stats.routes';
import { catalogRoutes, eventRoutes } from './modules/events/events.routes';
import { registrationRoutes } from './modules/registrations/registrations.routes';
import { teamRoutes } from './modules/teams/teams.routes';
import { attendanceRoutes } from './modules/attendance/attendance.routes';
import { notificationRoutes } from './modules/notifications/notifications.routes';
import { chatRoutes } from './modules/chat/chat.routes';
import { aiRoutes } from './modules/ai/ai.routes';
import { certificateRoutes, publicCertificateRoutes } from './modules/certificates/certificates.routes';
import { gamificationRoutes } from './modules/gamification/gamification.routes';
import { analyticsRoutes } from './modules/analytics/analytics.routes';
import { reportRoutes } from './modules/reports/reports.routes';
import { platformRoutes } from './modules/platform/platform.routes';
import { tenantRoutes } from './modules/tenants/tenants.routes';
import { opsRoutes } from './modules/ops/ops.routes';

export function apiRouter(limiters: Limiters) {
  const r = Router();

  r.get('/health', (_req, res) => {
    const db = isDatabaseReady();
    res.status(db ? 200 : 503).json({ success: db, data: { status: db ? 'ok' : 'degraded', database: db ? 'up' : 'down', uptimeSeconds: Math.round(process.uptime()) } });
  });

  r.use('/auth', authRoutes(limiters));
  r.use('/colleges', collegeRoutes(limiters));
  r.use('/departments', departmentRoutes);
  r.use('/users', userRoutes);
  r.use('/audit-logs', auditRouter);
  r.use('/stats', statsRoutes);
  r.use('/events', eventRoutes);
  r.use('/catalog', catalogRoutes);
  r.use('/registrations', registrationRoutes);
  r.use('/teams', teamRoutes(limiters));
  r.use('/attendance', attendanceRoutes(limiters));
  r.use('/notifications', notificationRoutes(limiters));
  r.use('/chat', chatRoutes(limiters));
  r.use('/ai', aiRoutes(limiters));
  // Slice 7
  r.use('/public/certificates', publicCertificateRoutes(limiters));
  r.use('/certificates', certificateRoutes(limiters));
  r.use('/gamification', gamificationRoutes(limiters));
  // Slice 8
  r.use('/analytics', analyticsRoutes);
  r.use('/reports', reportRoutes);
  r.use('/platform', platformRoutes);
  r.use('/tenant', tenantRoutes);
  r.use('/ops', opsRoutes);
  return r;
}
