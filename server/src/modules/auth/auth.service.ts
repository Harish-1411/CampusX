import { withLimit } from '../tenants/tenant.limits';
import type { Request } from 'express';
import { College, Department, User, type UserDoc } from '../../models';
import { env } from '../../config/env';
import { Errors } from '../../utils/errors';
import { randomToken, safeEqual, sha256 } from '../../utils/crypto';
import { DUMMY_HASH, hashPassword, verifyPassword } from '../../utils/password';
import { signAccessToken } from '../../utils/tokens';
import { sendMail } from '../../utils/mailer';
import { recordAudit } from '../audit/audit.service';
import { assertAccountUsable } from './account.guard';

export interface AuthResult {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  user: UserDoc;
}

const REUSE_GRACE_MS = 10_000;
const MAX_STORED_REFRESH_TOKENS = 10;

async function startSession(user: UserDoc, req: Request): Promise<AuthResult> {
  const { token, expiresIn } = signAccessToken({ sub: user.id, tv: user.tokenVersion });
  const refreshToken = randomToken();
  const now = new Date();
  await User.updateOne({ _id: user._id }, { $pull: { refreshTokens: { expiresAt: { $lt: now } } } });
  await User.updateOne(
    { _id: user._id },
    {
      $push: {
        refreshTokens: {
          $each: [
            {
              tokenHash: sha256(refreshToken),
              expiresAt: new Date(now.getTime() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
              createdAt: now,
              usedAt: null,
              userAgent: req.get('user-agent')?.slice(0, 300),
              ip: req.ip,
            },
          ],
          $slice: -MAX_STORED_REFRESH_TOKENS,
        },
      },
    },
  );
  return { accessToken: token, expiresIn, refreshToken, user };
}

// ---------------------------------------------------------------------------
// Registration (students only — privileged accounts are never self-service)
// ---------------------------------------------------------------------------
export async function registerStudent(
  input: { name: string; email: string; password: string; collegeId?: string; departmentId?: string },
  req: Request,
): Promise<AuthResult> {
  if (input.collegeId) {
    const college = await College.findOne({ _id: input.collegeId, status: 'active' }).select('_id').lean();
    if (!college) throw Errors.badRequest('The selected college is not available for registration');
  }
  if (input.departmentId) {
    if (!input.collegeId) throw Errors.badRequest('A department can only be chosen together with a college');
    const dept = await Department.findOne({ _id: input.departmentId, collegeId: input.collegeId, isActive: true }).select('_id').lean();
    if (!dept) throw Errors.badRequest('The selected department does not belong to this college');
  }
  if (await User.exists({ email: input.email })) throw Errors.conflict('An account with this email already exists', 'EMAIL_TAKEN');

  const passwordHash = await hashPassword(input.password);
  // Slice 8: joining a college counts against its people limit (independent students belong to no tenant).
  const user = await withLimit(input.collegeId ?? null, 'maxUsers', async (session) => (await User.create([{
    name: input.name,
    email: input.email,
    passwordHash,
    role: 'student', // forced server-side
    status: 'active',
    collegeId: input.collegeId ?? null,
    departmentId: input.departmentId ?? null,
  }], { session }))[0]!);
  await recordAudit({
    req,
    actor: { userId: user.id, role: user.role, email: user.email },
    collegeId: input.collegeId ?? null,
    action: 'auth.register',
    entityType: 'User',
    entityId: user.id,
  });
  return startSession(user, req);
}

// ---------------------------------------------------------------------------
// Login with progressive lock-out
// ---------------------------------------------------------------------------
export async function login(email: string, password: string, req: Request): Promise<AuthResult> {
  const user = await User.findOne({ email }).select('+passwordHash');

  if (user?.lockUntil && user.lockUntil > new Date()) {
    await recordAudit({ req, actor: { userId: user.id, role: user.role, email }, collegeId: user.collegeId ? String(user.collegeId) : null, action: 'auth.login_blocked', outcome: 'denied', metadata: { reason: 'locked' } });
    throw Errors.locked('Too many failed attempts. This account is temporarily locked; try again later.');
  }

  // Always run a bcrypt comparison so response time does not reveal whether the email exists.
  const valid = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !valid) {
    if (user) {
      const updated = await User.findByIdAndUpdate(user._id, { $inc: { failedLoginAttempts: 1 } }, { new: true });
      if (updated && updated.failedLoginAttempts >= env.MAX_LOGIN_ATTEMPTS) {
        await User.updateOne(
          { _id: user._id },
          { $set: { failedLoginAttempts: 0, lockUntil: new Date(Date.now() + env.LOCKOUT_MINUTES * 60_000) } },
        );
        await recordAudit({ req, actor: { userId: user.id, role: user.role, email }, collegeId: user.collegeId ? String(user.collegeId) : null, action: 'auth.lockout', outcome: 'denied' });
      }
    }
    await recordAudit({
      req,
      actor: user ? { userId: user.id, role: user.role, email } : { email },
      collegeId: user?.collegeId ? String(user.collegeId) : null,
      action: 'auth.login_failed',
      outcome: 'failure',
    });
    throw Errors.unauthorized('Invalid email or password');
  }

  try {
    await assertAccountUsable(user);
  } catch (err) {
    await recordAudit({ req, actor: { userId: user.id, role: user.role, email }, collegeId: user.collegeId ? String(user.collegeId) : null, action: 'auth.login_blocked', outcome: 'denied', metadata: { reason: (err as any).code } });
    throw err;
  }

  await User.updateOne({ _id: user._id }, { $set: { failedLoginAttempts: 0, lockUntil: null, lastLoginAt: new Date() } });
  await recordAudit({ req, actor: { userId: user.id, role: user.role, email }, collegeId: user.collegeId ? String(user.collegeId) : null, action: 'auth.login', entityType: 'User', entityId: user.id });
  return startSession(user, req);
}

// ---------------------------------------------------------------------------
// Refresh-token rotation with re-use detection
// ---------------------------------------------------------------------------
export async function refreshSession(rawToken: string | undefined, req: Request): Promise<AuthResult> {
  if (!rawToken) throw Errors.unauthorized('No session');
  const hash = sha256(rawToken);
  const now = new Date();

  const user = await User.findOneAndUpdate(
    { refreshTokens: { $elemMatch: { tokenHash: hash, usedAt: null, expiresAt: { $gt: now } } } },
    { $set: { 'refreshTokens.$[t].usedAt': now } },
    { arrayFilters: [{ 't.tokenHash': hash }], new: true },
  );

  if (!user) {
    const reused = await User.findOne({ refreshTokens: { $elemMatch: { tokenHash: hash, usedAt: { $ne: null } } } }).select('+refreshTokens');
    if (reused) {
      const entry = reused.refreshTokens.find((t) => t.tokenHash === hash);
      const withinGrace = entry?.usedAt && now.getTime() - entry.usedAt.getTime() < REUSE_GRACE_MS;
      if (!withinGrace) {
        // A rotated token was presented again: assume theft and revoke every session of this user.
        await User.updateOne({ _id: reused._id }, { $set: { refreshTokens: [] }, $inc: { tokenVersion: 1 } });
        await recordAudit({ req, actor: { userId: reused.id, role: reused.role, email: reused.email }, collegeId: reused.collegeId ? String(reused.collegeId) : null, action: 'auth.refresh_reuse_detected', outcome: 'denied' });
      }
    }
    throw Errors.unauthorized('Session expired. Please sign in again.');
  }

  await assertAccountUsable(user);
  return startSession(user, req);
}

export async function logout(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  const hash = sha256(rawToken);
  await User.updateOne({ 'refreshTokens.tokenHash': hash }, { $pull: { refreshTokens: { tokenHash: hash } } });
}

export async function logoutAll(userId: string): Promise<void> {
  await User.updateOne({ _id: userId }, { $set: { refreshTokens: [] }, $inc: { tokenVersion: 1 } });
}

// ---------------------------------------------------------------------------
// Password management
// ---------------------------------------------------------------------------
export async function changePassword(userId: string, currentPassword: string, newPassword: string, req: Request): Promise<AuthResult> {
  const user = await User.findById(userId).select('+passwordHash');
  if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) {
    await recordAudit({ req, action: 'auth.password_change', outcome: 'failure', metadata: { reason: 'wrong_current_password' } });
    throw Errors.badRequest('Current password is incorrect');
  }
  if (currentPassword === newPassword) throw Errors.badRequest('New password must be different from the current password');

  const updated = await User.findByIdAndUpdate(
    userId,
    { $set: { passwordHash: await hashPassword(newPassword), refreshTokens: [] }, $inc: { tokenVersion: 1 } },
    { new: true },
  );
  await recordAudit({ req, action: 'auth.password_change', entityType: 'User', entityId: userId });
  return startSession(updated!, req);
}

/** Creates a single-use password token (reset or first-time setup) and returns the raw value. */
export async function createPasswordToken(userId: string, ttlMinutes: number): Promise<string> {
  const raw = randomToken(32);
  await User.updateOne(
    { _id: userId },
    { $set: { passwordResetTokenHash: sha256(raw), passwordResetExpires: new Date(Date.now() + ttlMinutes * 60_000) } },
  );
  return raw;
}

export async function sendPasswordSetupEmail(user: UserDoc, kind: 'reset' | 'invite'): Promise<void> {
  const ttl = kind === 'reset' ? 30 : 72 * 60;
  const token = await createPasswordToken(user.id, ttl);
  const link = `${env.APP_URL}/reset-password?token=${token}`;
  const text =
    kind === 'reset'
      ? `Hi ${user.name},\n\nUse the link below to reset your CampusX password. It expires in 30 minutes.\n\n${link}\n\nIf you did not request this, you can ignore this email.`
      : `Hi ${user.name},\n\nAn account has been created for you on CampusX. Set your password using the link below (valid for 72 hours).\n\n${link}`;
  await sendMail({ to: user.email, subject: kind === 'reset' ? 'Reset your CampusX password' : 'Welcome to CampusX - set your password', text });
}

export async function forgotPassword(email: string, req: Request): Promise<void> {
  const user = await User.findOne({ email });
  // Identical outcome whether or not the account exists (prevents account enumeration).
  if (!user) return;
  await sendPasswordSetupEmail(user, 'reset');
  await recordAudit({ req, actor: { userId: user.id, role: user.role, email }, collegeId: user.collegeId ? String(user.collegeId) : null, action: 'auth.password_reset_requested', entityType: 'User', entityId: user.id });
}

export async function resetPassword(token: string, newPassword: string, req: Request): Promise<void> {
  const passwordHash = await hashPassword(newPassword);
  const user = await User.findOneAndUpdate(
    { passwordResetTokenHash: sha256(token), passwordResetExpires: { $gt: new Date() } },
    {
      $set: { passwordHash, failedLoginAttempts: 0, lockUntil: null, refreshTokens: [] },
      $unset: { passwordResetTokenHash: 1, passwordResetExpires: 1 },
      $inc: { tokenVersion: 1 },
    },
    { new: true },
  );
  if (!user) throw Errors.badRequest('This reset link is invalid or has expired');
  await recordAudit({ req, actor: { userId: user.id, role: user.role, email: user.email }, collegeId: user.collegeId ? String(user.collegeId) : null, action: 'auth.password_reset', entityType: 'User', entityId: user.id });
}

// ---------------------------------------------------------------------------
// First Super Admin bootstrap
// ---------------------------------------------------------------------------

/** Creates the one-and-only bootstrap Super Admin. Shared by the HTTP endpoint and the CLI. */
export async function createFirstSuperAdmin(input: { name: string; email: string; password: string }, req?: Request): Promise<UserDoc> {
  if (await User.exists({ role: 'super_admin' })) {
    throw Errors.conflict('The platform has already been initialised', 'BOOTSTRAP_COMPLETED');
  }
  try {
    const user = await User.create({
      name: input.name,
      email: input.email,
      passwordHash: await hashPassword(input.password),
      role: 'super_admin',
      status: 'active',
      isBootstrapAdmin: true, // partial unique index => at most one winner even under concurrent requests
    });
    await recordAudit({ req, actor: { userId: user.id, role: 'super_admin', email: user.email }, action: 'auth.bootstrap', entityType: 'User', entityId: user.id });
    return user;
  } catch (err: any) {
    if (err?.code === 11000) {
      throw Errors.conflict('The platform has already been initialised or the email is already in use', 'BOOTSTRAP_COMPLETED');
    }
    throw err;
  }
}

/** HTTP flow: disabled unless the operator configured BOOTSTRAP_TOKEN, and the caller must present it. */
export async function bootstrapFirstAdmin(
  input: { name: string; email: string; password: string },
  providedToken: string | undefined,
  req?: Request,
): Promise<UserDoc> {
  if (!env.BOOTSTRAP_TOKEN) throw Errors.notFound();
  if (!providedToken || !safeEqual(providedToken, env.BOOTSTRAP_TOKEN)) {
    await recordAudit({ req, action: 'auth.bootstrap', outcome: 'denied', metadata: { reason: 'invalid_token' } });
    throw Errors.forbidden('Invalid bootstrap token');
  }
  return createFirstSuperAdmin(input, req);
}
