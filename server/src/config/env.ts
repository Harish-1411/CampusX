import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { z } from 'zod';

// Load the first .env found (server/.env, then the monorepo root .env).
for (const candidate of [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '../.env')]) {
  if (fs.existsSync(candidate)) {
    dotenv.config({ path: candidate });
    break;
  }
}

const bool = (def: boolean) =>
  z.enum(['true', 'false']).default(def ? 'true' : 'false').transform((v) => v === 'true');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_ORIGINS: z.string().default('http://localhost:5173'),
  APP_URL: z.string().url().default('http://localhost:5173'),

  MONGODB_URI: z.string().optional(),
  MONGODB_DB_NAME: z.string().min(1).default('campusx'),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters').optional(),
  ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().int().min(1).max(120).default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  MAX_LOGIN_ATTEMPTS: z.coerce.number().int().min(3).max(20).default(5),
  LOCKOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  BOOTSTRAP_TOKEN: z.string().min(32, 'BOOTSTRAP_TOKEN must be at least 32 characters').optional(),

  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  RATE_LIMIT_ENABLED: bool(true),

  /** Slice 4: key material for QR pass tokens. Required in production; rotating it invalidates every issued pass. */
  QR_SECRET: z.string().min(32, 'QR_SECRET must be at least 32 characters').optional(),
  /** How long after the last session ends a pass stays valid. */
  QR_GRACE_MINUTES: z.coerce.number().int().min(0).max(10080).default(120),

  /** Slice 5: where chat attachments are stored on disk (relative paths resolve from the server working directory). */
  CHAT_UPLOAD_DIR: z.string().default('uploads/chat'),
  /** How long after sending a message its author may still edit it. 0 = no limit. */
  CHAT_EDIT_WINDOW_MINUTES: z.coerce.number().int().min(0).max(525600).default(1440),
  /** A user stays "online" for this long after their last socket closes, so page reloads do not flicker presence. */
  PRESENCE_GRACE_SECONDS: z.coerce.number().int().min(0).max(120).default(8),
  /** Background jobs: orphaned upload cleanup and the daily e-mail digest. Disabled in tests. */
  MAINTENANCE_ENABLED: bool(true),

  // ---------- Slice 6: AI career platform ----------
  /** Unset = AI features report "not configured". With only AI_API_KEY set, `anthropic` is assumed. */
  AI_PROVIDER: z.enum(['anthropic', 'openai', 'openai_compatible']).optional(),
  AI_API_KEY: z.string().min(8, 'AI_API_KEY looks too short').optional(),
  /** Anthropic defaults to claude-haiku-5-5. OpenAI and OpenAI-compatible providers must name a model. */
  AI_MODEL: z.string().trim().min(1).max(120).optional(),
  /** Optional stronger model for resume analysis, interview evaluation and roadmaps. Defaults to AI_MODEL. */
  AI_MODEL_HEAVY: z.string().trim().min(1).max(120).optional(),
  /** Override the provider endpoint (required for openai_compatible: Groq, OpenRouter, Ollama, Gemini's OpenAI endpoint, ...). */
  AI_BASE_URL: z.string().url().optional(),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(300_000).default(60_000),
  /** A streaming response that sends nothing for this long is aborted. */
  AI_STREAM_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(30_000),
  AI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  AI_RETRY_BASE_MS: z.coerce.number().int().min(0).max(10_000).default(600),
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(256).max(32_000).default(2_048),
  AI_HEAVY_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(512).max(64_000).default(6_000),
  /** Per signed-in user, per UTC day. Every provider call counts as one request. */
  AI_DAILY_REQUEST_LIMIT: z.coerce.number().int().min(1).max(100_000).default(150),
  AI_DAILY_TOKEN_LIMIT: z.coerce.number().int().min(1_000).max(100_000_000).default(400_000),
  /** Where uploaded resumes are stored (relative paths resolve from the server working directory). */
  RESUME_UPLOAD_DIR: z.string().default('uploads/resumes'),
  RESUME_MAX_PER_USER: z.coerce.number().int().min(1).max(100).default(10),

  // ---------- Slice 8: analytics ----------
  /** Analytics responses are cached in memory for this many seconds (0 disables the cache). Dashboards are read-only, so a short delay is harmless. */
  ANALYTICS_CACHE_SECONDS: z.coerce.number().int().min(0).max(600).default(30),
  /** Hard cap on the rows of any CSV export. */
  EXPORT_MAX_ROWS: z.coerce.number().int().min(100).max(50_000).default(10_000),

  SEED_ON_START: bool(false),

  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_SECURE: bool(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  EMAIL_FROM: z.string().default('CampusX <no-reply@campusx.example>'),
});

// Treat empty strings (e.g. "MONGODB_URI=") as "not set".
const raw = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v !== ''));
const parsed = schema.safeParse(raw);

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  throw new Error(`Invalid environment configuration:\n${issues}`);
}

const data = parsed.data;
const isProd = data.NODE_ENV === 'production';

if (isProd) {
  const missing: string[] = [];
  if (!data.MONGODB_URI) missing.push('MONGODB_URI');
  if (!data.JWT_ACCESS_SECRET) missing.push('JWT_ACCESS_SECRET');
  if (!data.QR_SECRET) missing.push('QR_SECRET');
  if (missing.length) throw new Error(`Missing required production environment variables: ${missing.join(', ')}`);
  if (data.SEED_ON_START) throw new Error('SEED_ON_START must not be enabled in production');
}
if (data.COOKIE_SAMESITE === 'none' && (data.COOKIE_SECURE ?? (isProd ? 'true' : 'false')) !== 'true') {
  throw new Error('COOKIE_SAMESITE=none requires COOKIE_SECURE=true');
}

let accessSecret = data.JWT_ACCESS_SECRET;
if (!accessSecret) {
  // Development / test convenience only: an ephemeral secret that dies with the process.
  accessSecret = crypto.randomBytes(48).toString('hex');
}

/** QR key: explicit QR_SECRET, otherwise (dev/test only) a domain-separated key derived from the JWT secret so passes survive restarts. */
const qrSecret = data.QR_SECRET ?? crypto.createHmac('sha256', accessSecret).update('campusx:qr-secret:v1').digest('hex');

/** AI provider configuration, resolved once. `missing` lists env var NAMES (never values) that still need setting. */
const aiProvider = data.AI_PROVIDER ?? (data.AI_API_KEY ? 'anthropic' : undefined);
const aiMissing: string[] = [];
if (!data.AI_API_KEY) aiMissing.push('AI_API_KEY');
if (aiProvider && aiProvider !== 'anthropic' && !data.AI_MODEL) aiMissing.push('AI_MODEL');
if (aiProvider === 'openai_compatible' && !data.AI_BASE_URL) aiMissing.push('AI_BASE_URL');
if (!aiProvider) aiMissing.unshift('AI_PROVIDER');
const aiModel = data.AI_MODEL ?? (aiProvider === 'anthropic' ? 'claude-haiku-5-5' : undefined);
const ai = {
  provider: aiProvider ?? null,
  apiKey: data.AI_API_KEY ?? null,
  model: aiModel ?? null,
  heavyModel: data.AI_MODEL_HEAVY ?? aiModel ?? null,
  baseUrl: data.AI_BASE_URL ?? (aiProvider === 'anthropic' ? 'https://api.anthropic.com' : aiProvider === 'openai' ? 'https://api.openai.com/v1' : null),
  configured: aiMissing.length === 0,
  missing: aiMissing,
};

export const env = {
  ...data,
  ai,
  qrSecret,
  isProd,
  isTest: data.NODE_ENV === 'test',
  jwtAccessSecret: accessSecret,
  clientOrigins: data.CLIENT_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
  cookieSecure: data.COOKIE_SECURE ? data.COOKIE_SECURE === 'true' : isProd,
};

export type Env = typeof env;
