import crypto from "node:crypto";
import { Router, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { AppError } from "./security-errors.js";
import { csrfProtection } from "./security-http.js";
import { profileUpdateSchema, registrationSchema, validateBody } from "./security-validation.js";
import type { AuthService } from "./auth-service.js";

const REFRESH_COOKIE_NAME = "room_refresh_token";
const CSRF_COOKIE_NAME = "room_csrf_token";
const CSRF_HEADER_NAME = "x-csrf-token";

const loginSchema = z.strictObject({
  email: z.email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128),
});

function parseCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

function generateCsrfToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

function setSessionCookies(
  res: Response,
  refreshToken: string,
  expiresAt: Date,
  csrfToken: string,
  secure: boolean,
): void {
  const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
  const refreshFlags = [
    `${REFRESH_COOKIE_NAME}=${encodeURIComponent(refreshToken)}`,
    "Path=/api/auth",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAge}`,
  ];
  const csrfFlags = [
    `${CSRF_COOKIE_NAME}=${encodeURIComponent(csrfToken)}`,
    "Path=/",
    "SameSite=Strict",
    `Max-Age=${maxAge}`,
  ];
  if (secure) {
    refreshFlags.push("Secure");
    csrfFlags.push("Secure");
  }
  res.setHeader("Set-Cookie", [refreshFlags.join("; "), csrfFlags.join("; ")]);
}

function clearSessionCookies(res: Response, secure: boolean): void {
  const refreshFlags = [
    `${REFRESH_COOKIE_NAME}=`,
    "Path=/api/auth",
    "HttpOnly",
    "SameSite=Strict",
    "Max-Age=0",
  ];
  const csrfFlags = [
    `${CSRF_COOKIE_NAME}=`,
    "Path=/",
    "SameSite=Strict",
    "Max-Age=0",
  ];
  if (secure) {
    refreshFlags.push("Secure");
    csrfFlags.push("Secure");
  }
  res.setHeader("Set-Cookie", [refreshFlags.join("; "), csrfFlags.join("; ")]);
}

function verifyDoubleSubmitCsrf(req: Request): void {
  const cookieCsrf = parseCookie(req.headers.cookie, CSRF_COOKIE_NAME);
  const headerCsrf = req.get(CSRF_HEADER_NAME);
  if (!cookieCsrf || !headerCsrf) {
    throw new AppError(403, "CSRF_INVALID");
  }
  const a = Buffer.from(cookieCsrf);
  const b = Buffer.from(headerCsrf);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new AppError(403, "CSRF_INVALID");
  }
}

export function createAuthRouter(options: {
  authService: AuthService;
  authenticate: RequestHandler;
  allowedOrigins: readonly string[];
  secureCookies: boolean;
}): Router {
  const router = Router();
  const { authService, authenticate, allowedOrigins, secureCookies } = options;
  const guardRefreshCsrf = csrfProtection({
    allowedOrigins,
    expectedToken: (locals) => locals.expectedCsrfToken as string | undefined,
  });

  router.post("/api/auth/register", validateBody(registrationSchema), async (req, res, next) => {
    try {
      const result = await authService.register(req.body);
      const csrfToken = generateCsrfToken();
      setSessionCookies(res, result.refreshToken, result.refreshExpiresAt, csrfToken, secureCookies);
      res.status(201).json({
        user: result.user,
        accessToken: result.accessToken,
        accessTokenExpiresAt: result.accessTokenExpiresAt,
        csrfToken,
      });
    } catch (error) {
      next(error);
    }
  });

  // SRS SEC-06: five failed logins per account per 15 minutes. Only failures count; success clears the account.
  const failures = new Map<string, { count: number; expires: number }>();
  const LOCK_MS = 15 * 60_000;

  router.post("/api/auth/login", validateBody(loginSchema), async (req, res, next) => {
    try {
      const email = (req.body as { email: string }).email;
      const time = Date.now();
      for (const [key, value] of failures) if (value.expires <= time) failures.delete(key);
      const entry = failures.get(email) ?? { count: 0, expires: time + LOCK_MS };
      if (entry.count >= 5) {
        res.setHeader("Retry-After", String(Math.ceil((entry.expires - time) / 1000)));
        throw new AppError(429, "RATE_LIMITED");
      }
      // Reserve the attempt before the slow hash so parallel guesses cannot all slip through.
      entry.count += 1;
      if (failures.size < 10_000 || failures.has(email)) failures.set(email, entry);
      const result = await authService.login(req.body);
      failures.delete(email);
      const csrfToken = generateCsrfToken();
      setSessionCookies(res, result.refreshToken, result.refreshExpiresAt, csrfToken, secureCookies);
      res.status(200).json({
        user: result.user,
        accessToken: result.accessToken,
        accessTokenExpiresAt: result.accessTokenExpiresAt,
        csrfToken,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/auth/refresh", (req, res, next) => {
    res.locals.expectedCsrfToken = parseCookie(req.headers.cookie, CSRF_COOKIE_NAME);
    guardRefreshCsrf(req, res, next);
  }, async (req: Request, res, next) => {
    try {
      const rawToken = parseCookie(req.headers.cookie, REFRESH_COOKIE_NAME);
      if (!rawToken) throw new AppError(401, "UNAUTHENTICATED");
      const result = await authService.refresh(rawToken);
      const nextCsrfToken = generateCsrfToken();
      setSessionCookies(res, result.refreshToken, result.refreshExpiresAt, nextCsrfToken, secureCookies);
      res.status(200).json({
        user: result.user,
        accessToken: result.accessToken,
        accessTokenExpiresAt: result.accessTokenExpiresAt,
        csrfToken: nextCsrfToken,
      });
    } catch (error) {
      if (!(error instanceof AppError && error.code === "CSRF_INVALID")) {
        clearSessionCookies(res, secureCookies);
      }
      next(error);
    }
  });

  router.post("/api/auth/logout", (req, res, next) => {
    res.locals.expectedCsrfToken = parseCookie(req.headers.cookie, CSRF_COOKIE_NAME);
    guardRefreshCsrf(req, res, next);
  }, async (req: Request, res, next) => {
    try {
      const rawRefreshToken = parseCookie(req.headers.cookie, REFRESH_COOKIE_NAME);
      let familyId: string | undefined;
      const authHeader = req.get("authorization");
      if (authHeader?.startsWith("Bearer ")) {
        try {
          familyId = (await authService.verifyAccessToken(authHeader.slice(7))).familyId;
        } catch {
          // Allow logout via refresh cookie even when access token is expired
        }
      }
      await authService.logout({ rawRefreshToken, familyId });
      clearSessionCookies(res, secureCookies);
      res.status(200).json({
        loggedOut: true,
        refreshRevoked: true,
        accessTokenNote: "Refresh token family is revoked immediately; any already-issued access token remains valid only until its short expiry.",
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/auth/me", authenticate, async (_req, res, next) => {
    try {
      const userId = res.locals.authenticatedUserId as string | undefined;
      if (!userId) throw new AppError(401, "UNAUTHENTICATED");
      const user = await authService.getUserById(userId);
      res.status(200).json({ user });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/api/auth/me", authenticate, validateBody(profileUpdateSchema), async (req, res, next) => {
    try {
      const userId = res.locals.authenticatedUserId as string | undefined;
      if (!userId) throw new AppError(401, "UNAUTHENTICATED");
      const user = await authService.updateProfile(userId, req.body);
      res.status(200).json({ user });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
