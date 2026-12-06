import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { Errors } from './errors';

const ISSUER = 'campusx';
const AUDIENCE = 'campusx-api';

export interface AccessTokenPayload {
  sub: string;
  /** token version: bumping it on the user revokes every issued access token */
  tv: number;
  /** Expiry (seconds since epoch); present on verified tokens. */
  exp?: number;
}

export function signAccessToken(payload: AccessTokenPayload): { token: string; expiresIn: number } {
  const expiresIn = env.ACCESS_TOKEN_TTL_MINUTES * 60;
  const token = jwt.sign(payload, env.jwtAccessSecret, {
    algorithm: 'HS256',
    expiresIn,
    issuer: ISSUER,
    audience: AUDIENCE,
  });
  return { token, expiresIn };
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  let decoded: string | jwt.JwtPayload;
  try {
    decoded = jwt.verify(token, env.jwtAccessSecret, {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: AUDIENCE,
    });
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) throw Errors.unauthorized('Access token expired');
    throw Errors.unauthorized('Invalid token');
  }
  if (typeof decoded === 'string' || typeof decoded.sub !== 'string' || typeof decoded.tv !== 'number') {
    throw Errors.unauthorized('Invalid token');
  }
  return { sub: decoded.sub, tv: decoded.tv, exp: typeof decoded.exp === 'number' ? decoded.exp : undefined };
}
