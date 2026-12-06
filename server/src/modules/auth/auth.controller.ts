import type { CookieOptions, Response } from 'express';
import { College } from '../../models';
import { env } from '../../config/env';
import { asyncHandler } from '../../utils/asyncHandler';
import { Errors } from '../../utils/errors';
import { created, ok } from '../../utils/response';
import * as auth from './auth.service';

export const REFRESH_COOKIE = 'cx_refresh';

const cookieBase = (): CookieOptions => ({
  httpOnly: true,
  secure: env.cookieSecure,
  sameSite: env.COOKIE_SAMESITE,
  path: '/api/v1/auth',
});

function sendSession(res: Response, result: auth.AuthResult, status = 200) {
  res.cookie(REFRESH_COOKIE, result.refreshToken, { ...cookieBase(), maxAge: env.REFRESH_TOKEN_TTL_DAYS * 86_400_000 });
  const body = { accessToken: result.accessToken, expiresIn: result.expiresIn, user: result.user.toJSON() };
  return status === 201 ? created(res, body) : ok(res, body);
}

export const register = asyncHandler(async (req, res) => {
  sendSession(res, await auth.registerStudent(req.body, req), 201);
});

export const login = asyncHandler(async (req, res) => {
  sendSession(res, await auth.login(req.body.email, req.body.password, req));
});

export const refresh = asyncHandler(async (req, res) => {
  try {
    sendSession(res, await auth.refreshSession(req.cookies?.[REFRESH_COOKIE], req));
  } catch (err) {
    res.clearCookie(REFRESH_COOKIE, cookieBase());
    throw err;
  }
});

export const logout = asyncHandler(async (req, res) => {
  await auth.logout(req.cookies?.[REFRESH_COOKIE]);
  res.clearCookie(REFRESH_COOKIE, cookieBase());
  ok(res, { loggedOut: true });
});

export const logoutAll = asyncHandler(async (req, res) => {
  await auth.logoutAll(req.auth!.userId);
  res.clearCookie(REFRESH_COOKIE, cookieBase());
  ok(res, { loggedOut: true });
});

export const me = asyncHandler(async (req, res) => {
  const { User } = await import('../../models');
  const user = await User.findById(req.auth!.userId);
  if (!user) throw Errors.unauthorized();
  const college = user.collegeId
    ? await College.findById(user.collegeId).select('name code status logoUrl signatoryName signatoryTitle')
    : null;
  ok(res, { user: user.toJSON(), college: college?.toJSON() ?? null });
});

export const changePassword = asyncHandler(async (req, res) => {
  sendSession(res, await auth.changePassword(req.auth!.userId, req.body.currentPassword, req.body.newPassword, req));
});

export const forgotPassword = asyncHandler(async (req, res) => {
  await auth.forgotPassword(req.body.email, req);
  res.status(202).json({ success: true, data: { message: 'If an account exists for this email, a reset link has been sent.' } });
});

export const resetPassword = asyncHandler(async (req, res) => {
  await auth.resetPassword(req.body.token, req.body.newPassword, req);
  ok(res, { message: 'Password updated. You can now sign in.' });
});

export const bootstrap = asyncHandler(async (req, res) => {
  const user = await auth.bootstrapFirstAdmin(req.body, req.get('x-bootstrap-token') ?? undefined, req);
  created(res, { user: user.toJSON(), message: 'First Super Admin created. Remove BOOTSTRAP_TOKEN from the server environment.' });
});
