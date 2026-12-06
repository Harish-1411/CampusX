import type { Request } from 'express';
import mongoose from 'mongoose';
import type { AuthContext } from '../types/auth';
import { User } from '../models';
import { asyncHandler } from '../utils/asyncHandler';
import { Errors } from '../utils/errors';
import { verifyAccessToken } from '../utils/tokens';
import { assertAccountUsable } from '../modules/auth/account.guard';

/**
 * Verifies the bearer token, then loads the user from the database so that role,
 * college, status and token version are always authoritative (JWT claims are never trusted
 * for authorization). Suspensions, role changes and college suspensions take effect immediately.
 */
export async function resolveAuth(req: Request): Promise<AuthContext> {
  const header = req.headers.authorization;
  if (!header || !/^Bearer\s+\S+$/i.test(header)) throw Errors.unauthorized();
  return (await resolveAuthFromToken(header.replace(/^Bearer\s+/i, '').trim())).auth;
}

/** Same checks as `resolveAuth`, for transports without Express requests (Socket.IO). Also returns the token expiry. */
export async function resolveAuthFromToken(token: string): Promise<{ auth: AuthContext; exp?: number }> {
  const payload = verifyAccessToken(token);
  if (!mongoose.isValidObjectId(payload.sub)) throw Errors.unauthorized('Invalid token');

  const user = await User.findById(payload.sub);
  if (!user || user.tokenVersion !== payload.tv) throw Errors.unauthorized('Session is no longer valid');
  await assertAccountUsable(user);

  return {
    exp: payload.exp,
    auth: {
      userId: user.id,
      role: user.role as any,
      collegeId: user.collegeId ? String(user.collegeId) : null,
      departmentId: user.departmentId ? String(user.departmentId) : null,
      email: user.email,
      name: user.name,
    },
  };
}

export const authenticate = asyncHandler(async (req, _res, next) => {
  req.auth = await resolveAuth(req);
  next();
});

/** For public endpoints that personalise their output: an absent or invalid token simply means "anonymous". */
export const optionalAuth = asyncHandler(async (req, _res, next) => {
  if (req.headers.authorization) {
    try {
      req.auth = await resolveAuth(req);
    } catch {
      /* treat as anonymous */
    }
  }
  next();
});
