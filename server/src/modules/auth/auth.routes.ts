import { Router } from 'express';
import type { Limiters } from '../../middleware/rateLimit';
import { authenticate } from '../../middleware/authenticate';
import { requireClientHeader } from '../../middleware/requireClientHeader';
import { validate } from '../../middleware/validate';
import * as c from './auth.controller';
import * as v from './auth.validation';

export function authRoutes(limiters: Limiters) {
  const r = Router();
  r.post('/register', limiters.register, validate({ body: v.registerSchema }), c.register);
  r.post('/login', limiters.login, validate({ body: v.loginSchema }), c.login);
  r.post('/refresh', limiters.login, requireClientHeader, c.refresh);
  r.post('/logout', requireClientHeader, c.logout);
  r.post('/logout-all', authenticate, c.logoutAll);
  r.get('/me', authenticate, c.me);
  r.post('/change-password', authenticate, validate({ body: v.changePasswordSchema }), c.changePassword);
  r.post('/forgot-password', limiters.sensitive, validate({ body: v.forgotPasswordSchema }), c.forgotPassword);
  r.post('/reset-password', limiters.sensitive, validate({ body: v.resetPasswordSchema }), c.resetPassword);
  r.post('/bootstrap', limiters.sensitive, validate({ body: v.bootstrapSchema }), c.bootstrap);
  return r;
}
