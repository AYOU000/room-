import { sessionAuth } from "./session-auth.js";
import { sessionRuntime } from "./session-runtime.js";
import express, { type Request } from "express";
import cors from "cors";
import { AccessToken, TrackSource } from "livekit-server-sdk";
import { loadSecurityConfig, type SecurityConfig } from "./security-config.js";
import { AppError, errorHandler, notFound } from "./security-errors.js";
import { requestContext, securityHeaders, requireJson, validateOrigin } from "./security-http.js";
import { createRateLimiter, isPollingRead, limitAuthenticatedReads } from "./security-rate-limit.js";
import { mediaTokenRequestSchema, uuidSchema, validateBody } from "./security-validation.js";
import { PrismaClient } from "@prisma/client";
import { createRoomRouter } from "./room-routes.js";
import { PrismaRoomLifecycleService, type RoomLifecycleService } from "./room-lifecycle.js";
import { AuthService, PrismaAuthStore } from "./auth-service.js";
import { createAuthRouter } from "./auth-routes.js";
import { createEvaluationHistoryRouter } from "./evaluation-history-routes.js";
import type { RequestHandler } from "express";

export type AuthorizedMedia = { roomName: string; identity: string };
export type MediaAuthorizer = (request: Request) => Promise<AuthorizedMedia>;
export type AuditRecord = {
  requestId: string; method: string; route: string; status: number;
  errorCode?: string; durationMs: number;
};

const defaultPrisma = new PrismaClient();

export function createApp(options: {
  config?: SecurityConfig;
  authorizeMedia?: MediaAuthorizer;
  roomService?: RoomLifecycleService;
  authService?: AuthService;
  authenticateUser?: RequestHandler;
  consentVersion?: string;
  now?: () => Date;
  audit?: (record: AuditRecord) => void;
} = {}) {
  const config = options.config ?? loadSecurityConfig();
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustedProxies);
  app.use(requestContext(options.audit ?? ((record) => console.info(JSON.stringify(record)))));
  app.use(securityHeaders(config));
  // LiveKit server -> API webhook. Mounted before origin/rate-limit/JSON middleware: it has no Origin, arrives
  // from one shared IP and uses application/webhook+json. Authenticity = signed JWT + body hash (session-runtime).
  app.post("/api/webhooks/livekit", express.raw({ type: "application/webhook+json", limit: "64kb" }), (req, res, next) => {
    const runtime = app.locals.sessionRuntime;
    if (!runtime) { next(new AppError(503, "SERVICE_UNAVAILABLE")); return; }
    Promise.resolve(runtime.webhookRoute(req, res, next)).catch(next);
  });
  app.use(validateOrigin(config.allowedOrigins));
  app.use(cors({
    origin: (origin, done) => done(null, !!origin && config.allowedOrigins.includes(origin)),
    credentials: true,
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-CSRF-Token"],
    exposedHeaders: ["X-Request-ID", "Retry-After"],
    maxAge: 600,
  }));
  // SRS SEC-06: 60 *attempts* per IP per 15 min guards credentials. Normal signed-in traffic (lobby and room
  // polling, preflight, tokens) needs its own, larger budget or two users are locked out within minutes.
  app.use(createRateLimiter({ limit: config.apiLimit, windowMs: 15 * 60_000 }));
  const readIpLimit = createRateLimiter({ limit: 120, windowMs: 60_000 });
  const readUserLimit = createRateLimiter({ limit: 60, windowMs: 60_000,
    key: (_req, res) => res.locals.authenticatedUserId });
  app.use((req, res, next) => isPollingRead(req) ? readIpLimit(req, res, next) : next());
  app.use(["/api/auth/login", "/api/auth/register", "/api/rooms/token"],
    createRateLimiter({ limit: config.ipLimit, windowMs: 15 * 60_000 }));
  app.use(requireJson);
  app.use(express.json({ limit: "16kb", strict: true, inflate: false }));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "room-api" });
  });

  const roomService = options.roomService ?? new PrismaRoomLifecycleService(defaultPrisma);

  const localAuthService = options.authService ?? (
    process.env.AUTH_JWT_SECRET && process.env.AUTH_JWT_SECRET.length >= 32
      ? new AuthService(new PrismaAuthStore(defaultPrisma), {
          jwtSecret: process.env.AUTH_JWT_SECRET,
          issuer: process.env.AUTH_ISSUER,
          audience: process.env.AUTH_AUDIENCE,
          now: options.now,
        })
      : undefined
  );

  app.post("/api/rooms/token", validateBody(mediaTokenRequestSchema), async (req, res) => {
    let media: AuthorizedMedia;
    if (options.authorizeMedia) {
      media = await options.authorizeMedia(req);
      const checked = mediaTokenRequestSchema.safeParse(media);
      if (!checked.success) throw new AppError(503, "SERVICE_UNAVAILABLE");
      media = checked.data;
    } else if (config.allowDevMediaTokens && config.environment !== "production") {
      media = req.body;
    } else {
      throw new AppError(503, "MEDIA_AUTHORIZATION_UNAVAILABLE");
    }
    // This legacy token endpoint must never mint identities in a session room.
    if (media.roomName.startsWith("room_") && uuidSchema.safeParse(media.roomName.slice(5)).success) {
      throw new AppError(403, "FORBIDDEN");
    }
    if (!config.livekitApiKey || !config.livekitApiSecret) {
      throw new AppError(503, "SERVICE_UNAVAILABLE");
    }
    const token = new AccessToken(config.livekitApiKey, config.livekitApiSecret, {
      identity: media.identity, ttl: "5m",
    });
    token.addGrant({
      roomJoin: true, room: media.roomName,
      canPublish: true, canPublishSources: [TrackSource.MICROPHONE],
      canSubscribe: true, canPublishData: false,
      canUpdateOwnMetadata: false, roomAdmin: false, roomRecord: false,
    });
    res.json({ ...media, token: await token.toJwt(), serverUrl: config.livekitPublicUrl });
  });

  const consentVersion = options.consentVersion ?? process.env.CONSENT_VERSION ?? 'privacy-v1';
  let authenticateUser = options.authenticateUser && limitAuthenticatedReads(options.authenticateUser, readUserLimit);
  if (!options.roomService && !authenticateUser) {
    const auth = sessionAuth(process.env, localAuthService);
    const runtime = sessionRuntime(defaultPrisma, roomService as PrismaRoomLifecycleService, config, consentVersion);
    authenticateUser = limitAuthenticatedReads(auth.middleware, readUserLimit);
    runtime.routes(app, authenticateUser);
    app.locals.sessionRuntime = runtime;
    app.locals.verifySession = auth.verify;
  } else if (localAuthService && !authenticateUser) {
    authenticateUser = limitAuthenticatedReads(sessionAuth(process.env, localAuthService).middleware, readUserLimit);
  }

  if (localAuthService && authenticateUser) {
    app.use(createAuthRouter({
      authService: localAuthService,
      authenticate: authenticateUser,
      allowedOrigins: config.allowedOrigins,
      secureCookies: config.environment === "production",
    }));
  }

  if (authenticateUser) {
    app.use(createEvaluationHistoryRouter({
      prisma: defaultPrisma,
      authenticate: authenticateUser,
    }));
  }

  app.use(createRoomRouter({
    service: roomService,
    authenticate: authenticateUser,
    consentVersion,
    now: options.now,
    onSessionState: app.locals.sessionRuntime?.onSessionState,
    startRoom: app.locals.sessionRuntime?.startRoom,
  }));
  app.use(notFound);
  app.use(errorHandler);
  return app;
}

export const app = createApp();
