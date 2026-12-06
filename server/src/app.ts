import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { createLimiters, type LimitConfig, type LimiterName } from './middleware/rateLimit';
import { requestId } from './middleware/requestId';
import { apiRouter } from './routes';

export interface AppOptions {
  rateLimits?: Partial<Record<LimiterName, LimitConfig>>;
  rateLimitEnabled?: boolean;
}

export function createApp(options: AppOptions = {}) {
  const app = express();
  app.disable('x-powered-by');
  if (env.TRUST_PROXY > 0) app.set('trust proxy', env.TRUST_PROXY);

  app.use(requestId);
  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        // Non-browser clients send no Origin header; browsers must be on the allow-list.
        if (!origin || env.clientOrigins.includes(origin)) return callback(null, true);
        callback(new Error('CORS_ORIGIN_NOT_ALLOWED'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-CampusX-Client', 'X-Request-Id', 'X-Bootstrap-Token', 'X-File-Name'],
      exposedHeaders: ['Content-Disposition', 'X-Export-Rows', 'X-Export-Truncated'],
      maxAge: 600,
    }),
  );
  if (!env.isTest) app.use(morgan(env.isProd ? 'combined' : 'dev'));

  const limiters = createLimiters(options.rateLimits, options.rateLimitEnabled ?? env.RATE_LIMIT_ENABLED);
  app.use('/api', limiters.global);
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.use('/api/v1', apiRouter(limiters));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
