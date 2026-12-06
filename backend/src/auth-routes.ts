import { Router, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { AppError } from "./security-errors.js";
import { registrationSchema, validateBody } from "./security-validation.js";
import type { AuthService } from "./auth-service.js";

const REFRESH_COOKIE_NAME = "room_refresh_token";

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

function setRefreshCookie(res: Response, token: string, expiresAt: Date, secure: boolean): void {
  const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
  const flags = [
    `${REFRESH_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/api/auth",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (secure) flags.push("Secure");
  res.setHeader("Set-Cookie", flags.join("; "));
}

function clearRefreshCookie(res: Response, secure: boolean): void {
  const flags = [
    `${REFRESH_COOKIE_NAME}=`,
    "Path=/api/auth",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (secure) flags.push("Secure");
  res.setHeader("Set-Cookie", flags.join("; "));
}

export function createAuthRouter(options: {
  authService: AuthService;
  authenticate: RequestHandler;
  secureCookies: boolean;
}): Router {
  const router = Router();
  const { authService, authenticate, secureCookies } = options;

  router.post("/api/auth/register", validateBody(registrationSchema), async (req, res, next) => {
    try {
      const result = await authService.register(req.body);
      setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt, secureCookies);
      res.status(201).json({
        user: result.user,
        accessToken: result.accessToken,
        accessTokenExpiresAt: result.accessTokenExpiresAt,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/auth/login", validateBody(loginSchema), async (req, res, next) => {
    try {
      const result = await authService.login(req.body);
      setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt, secureCookies);
      res.status(200).json({
        user: result.user,
        accessToken: result.accessToken,
        accessTokenExpiresAt: result.accessTokenExpiresAt,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/auth/refresh", async (req: Request, res, next) => {
    try {
      const rawToken = parseCookie(req.headers.cookie, REFRESH_COOKIE_NAME);
      if (!rawToken) throw new AppError(401, "UNAUTHENTICATED");
      const result = await authService.refresh(rawToken);
      setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt, secureCookies);
      res.status(200).json({
        user: result.user,
        accessToken: result.accessToken,
        accessTokenExpiresAt: result.accessTokenExpiresAt,
      });
    } catch (error) {
      clearRefreshCookie(res, secureCookies);
      next(error);
    }
  });

  router.post("/api/auth/logout", async (req: Request, res, next) => {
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
      clearRefreshCookie(res, secureCookies);
      res.status(204).send();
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

  return router;
}
