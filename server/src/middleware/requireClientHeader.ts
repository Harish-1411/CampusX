import type { RequestHandler } from 'express';
import { Errors } from '../utils/errors';

/**
 * CSRF defence for cookie-authenticated endpoints (refresh / logout). A custom header cannot be sent
 * cross-site without a CORS pre-flight, which the restricted CORS policy rejects.
 */
export const requireClientHeader: RequestHandler = (req, _res, next) => {
  if (req.get('x-campusx-client') !== 'web') return next(Errors.forbidden('Missing client header'));
  next();
};
