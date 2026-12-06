import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../utils/errors';

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({
    success: false,
    error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.originalUrl.split('?')[0]} not found` },
    requestId: req.requestId,
  });
};

export const errorHandler: ErrorRequestHandler = (err: any, req, res, _next) => {
  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Something went wrong. Please try again.';
  let details: unknown;

  if (err instanceof AppError) {
    ({ status, code, message, details } = err);
  } else if (err instanceof ZodError) {
    status = 400;
    code = 'VALIDATION_ERROR';
    message = 'Validation failed';
    details = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  } else if (err?.name === 'ValidationError' && err.errors) {
    status = 400;
    code = 'VALIDATION_ERROR';
    message = 'Validation failed';
    details = Object.values<any>(err.errors).map((e) => ({ path: e.path, message: e.message }));
  } else if (err?.name === 'CastError') {
    status = 400;
    code = 'BAD_REQUEST';
    message = 'Invalid value supplied';
  } else if (err?.code === 11000) {
    status = 409;
    code = 'DUPLICATE_KEY';
    message = 'A record with these details already exists';
    details = { fields: Object.keys(err.keyPattern ?? {}) };
  } else if (err?.type === 'entity.parse.failed') {
    status = 400;
    code = 'BAD_REQUEST';
    message = 'Malformed JSON body';
  } else if (err?.type === 'entity.too.large') {
    status = 413;
    code = 'PAYLOAD_TOO_LARGE';
    message = 'Request body is too large';
  } else if (err?.message === 'CORS_ORIGIN_NOT_ALLOWED') {
    status = 403;
    code = 'CORS_FORBIDDEN';
    message = 'Origin not allowed';
  }

  if (status >= 500) {
    console.error(`[error] ${req.method} ${req.originalUrl} (${req.requestId})`, err);
  }

  res.status(status).json({
    success: false,
    error: { code, message, ...(details !== undefined ? { details } : {}) },
    requestId: req.requestId,
  });
};
