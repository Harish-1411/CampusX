import type { RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../config/env';
import { Errors } from '../utils/errors';

export interface LimitConfig {
  windowMs: number;
  max: number;
}
export type LimiterName = 'global' | 'login' | 'register' | 'sensitive' | 'scan' | 'attendance' | 'chat' | 'chatSend' | 'chatUpload' | 'ai' | 'aiGenerate' | 'aiUpload' | 'verify' | 'gamification' | 'certificates';
export type Limiters = Record<LimiterName, RequestHandler>;

const DEFAULTS: Record<LimiterName, LimitConfig> = {
  global: { windowMs: 15 * 60_000, max: 600 },
  login: { windowMs: 15 * 60_000, max: 20 },
  register: { windowMs: 60 * 60_000, max: 30 },
  sensitive: { windowMs: 60 * 60_000, max: 10 },
  /** Per signed-in user (not per IP): a busy gate at one college shares a single NAT address. */
  scan: { windowMs: 60_000, max: 120 },
  attendance: { windowMs: 60_000, max: 300 },
  /** Slice 5, all per signed-in user: general chat API traffic, message-writing actions, and file uploads. */
  chat: { windowMs: 60_000, max: 400 },
  chatSend: { windowMs: 60_000, max: 60 },
  chatUpload: { windowMs: 60_000, max: 20 },
  /** Slice 6, per signed-in user: general AI API traffic, AI-generating actions (each one costs money), and resume uploads. */
  ai: { windowMs: 60_000, max: 240 },
  aiGenerate: { windowMs: 60_000, max: 20 },
  aiUpload: { windowMs: 60_000, max: 12 },
  /** Slice 7. `verify` is the PUBLIC certificate check: per IP, deliberately tight to make enumeration pointless. */
  verify: { windowMs: 60_000, max: 30 },
  /** Per signed-in user: points / badges / leaderboard traffic, and certificate management + PDF downloads. */
  gamification: { windowMs: 60_000, max: 240 },
  certificates: { windowMs: 60_000, max: 120 },
};

/** Limiters that must key on the authenticated user because many staff share one public IP. */
const PER_USER: LimiterName[] = ['scan', 'attendance', 'chat', 'chatSend', 'chatUpload', 'ai', 'aiGenerate', 'aiUpload', 'gamification', 'certificates'];

/** Attendance and notification traffic has its own per-user limiters; the per-IP global one would throttle a whole gate. */
const OWN_LIMITER = /^\/api\/v1\/(attendance|notifications|chat|ai|gamification|certificates)(\/|\?|$)/;

const passthrough: RequestHandler = (_req, _res, next) => next();

export function createLimiters(overrides: Partial<Record<LimiterName, LimitConfig>> = {}, enabled = env.RATE_LIMIT_ENABLED): Limiters {
  const build = (name: LimiterName): RequestHandler => {
    if (!enabled) return passthrough;
    const cfg = { ...DEFAULTS[name], ...overrides[name] };
    return rateLimit({
      windowMs: cfg.windowMs,
      limit: cfg.max,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      handler: (_req, _res, next) => next(Errors.tooMany()),
      ...(name === 'global' ? { skip: (req: any) => OWN_LIMITER.test(req.originalUrl ?? '') } : {}),
      ...(PER_USER.includes(name)
        ? { keyGenerator: (req: any) => `u:${req.auth?.userId ?? 'anon'}` }
        : {}),
    });
  };
  return {
    global: build('global'), login: build('login'), register: build('register'), sensitive: build('sensitive'), scan: build('scan'), attendance: build('attendance'),
    chat: build('chat'), chatSend: build('chatSend'), chatUpload: build('chatUpload'),
    ai: build('ai'), aiGenerate: build('aiGenerate'), aiUpload: build('aiUpload'),
    verify: build('verify'), gamification: build('gamification'), certificates: build('certificates'),
  };
}
