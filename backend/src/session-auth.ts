import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { RequestHandler } from 'express';
import { AppError } from './security-errors.js';
import { uuidSchema } from './security-validation.js';
import type { AuthService } from './auth-service.js';

export function sessionAuth(env = process.env, localAuthService?: AuthService) {
  const issuer = env.AUTH_ISSUER;
  const audience = env.AUTH_AUDIENCE;
  const url = env.AUTH_JWKS_URL;
  if (url && new URL(url).protocol !== 'https:') throw new Error('AUTH_JWKS_URL must use HTTPS');
  const keys = url ? createRemoteJWKSet(new URL(url)) : undefined;

  async function verify(header?: string): Promise<string> {
    if (!header?.startsWith('Bearer ')) throw new AppError(401, 'UNAUTHENTICATED');
    const token = header.slice(7);

    // 1. Prefer local AuthService when configured (HS256 + DB family revocation check)
    if (localAuthService) {
      const verified = await localAuthService.verifyAccessToken(token);
      return verified.userId;
    }

    // 2. Fallback to external JWKS (RS256/ES256)
    if (!issuer || !audience || !keys) throw new AppError(503, 'SERVICE_UNAVAILABLE');
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer, audience, algorithms: ['RS256', 'ES256'], requiredClaims: ['sub', 'exp', 'iat'],
      });
      return uuidSchema.parse(payload.sub);
    } catch { throw new AppError(401, 'UNAUTHENTICATED'); }
  }

  const middleware: RequestHandler = async (req, res, next) => {
    try { res.locals.authenticatedUserId = await verify(req.get('authorization')); next(); }
    catch (error) { next(error); }
  };
  return { verify, middleware };
}
