import crypto from "node:crypto";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import {
  AuthService,
  hashPassword,
  verifyPassword,
  type AuthStore,
  type StoredRefreshTokenRecord,
  type StoredUserRecord,
} from "../src/auth-service.js";
import { loadSecurityConfig } from "../src/security-config.js";
import { AppError } from "../src/security-errors.js";

class InMemoryAuthStore implements AuthStore {
  private users = new Map<string, StoredUserRecord>();
  private tokens = new Map<string, StoredRefreshTokenRecord>();

  async createUser(data: { emailNormalized: string; displayName: string; passwordHash: string }): Promise<StoredUserRecord> {
    for (const u of this.users.values()) {
      if (u.emailNormalized === data.emailNormalized) throw new AppError(409, "STATE_CONFLICT");
    }
    const user: StoredUserRecord = {
      id: crypto.randomUUID(),
      emailNormalized: data.emailNormalized,
      displayName: data.displayName,
      passwordHash: data.passwordHash,
      createdAt: new Date(),
    };
    this.users.set(user.id, user);
    return user;
  }

  async findUserByEmail(emailNormalized: string): Promise<StoredUserRecord | null> {
    for (const u of this.users.values()) {
      if (u.emailNormalized === emailNormalized) return u;
    }
    return null;
  }

  async findUserById(id: string): Promise<StoredUserRecord | null> {
    return this.users.get(id) ?? null;
  }

  async createRefreshToken(data: {
    userId: string;
    tokenHash: string;
    familyId: string;
    expiresAt: Date;
  }): Promise<StoredRefreshTokenRecord> {
    const row: StoredRefreshTokenRecord = {
      id: crypto.randomUUID(),
      userId: data.userId,
      tokenHash: data.tokenHash,
      familyId: data.familyId,
      expiresAt: data.expiresAt,
      usedAt: null,
      revokedAt: null,
      replacedById: null,
    };
    this.tokens.set(row.id, row);
    return row;
  }

  async findRefreshTokenByHash(tokenHash: string): Promise<StoredRefreshTokenRecord | null> {
    for (const t of this.tokens.values()) {
      if (t.tokenHash === tokenHash) return t;
    }
    return null;
  }

  async rotateRefreshToken(params: {
    oldTokenId: string;
    userId: string;
    familyId: string;
    newTokenHash: string;
    newExpiresAt: Date;
    now: Date;
  }): Promise<StoredRefreshTokenRecord> {
    const next = await this.createRefreshToken({
      userId: params.userId,
      tokenHash: params.newTokenHash,
      familyId: params.familyId,
      expiresAt: params.newExpiresAt,
    });
    const old = this.tokens.get(params.oldTokenId);
    if (old) {
      old.usedAt = params.now;
      old.replacedById = next.id;
    }
    return next;
  }

  async revokeFamily(familyId: string, now: Date): Promise<void> {
    for (const t of this.tokens.values()) {
      if (t.familyId === familyId && t.revokedAt === null) {
        t.revokedAt = now;
      }
    }
  }

  async isFamilyRevoked(familyId: string): Promise<boolean> {
    for (const t of this.tokens.values()) {
      if (t.familyId === familyId && t.revokedAt === null) return false;
    }
    return true;
  }
}

function cookieFrom(setCookie: string[] | string | undefined): string {
  if (!setCookie) return "";
  const list = Array.isArray(setCookie) ? setCookie : [setCookie];
  return list.map((c) => c.split(";")[0] ?? "").filter(Boolean).join("; ");
}

describe("Auth & Sessions (FR-01, FR-02, FR-03, SEC-03, SEC-04)", () => {
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    const store = new InMemoryAuthStore();
    const authService = new AuthService(store, {
      jwtSecret: crypto.randomBytes(32).toString("hex"),
      issuer: "room-api",
      audience: "room-client",
    });
    const config = loadSecurityConfig({
      NODE_ENV: "test",
      ALLOWED_ORIGINS: "http://localhost:5173",
    });
    app = createApp({ config, authService, audit: () => {} });
  });

  it("registers a user, rejects duplicate normalized emails, and returns generic login failure", async () => {
    const reg = await request(app)
      .post("/api/auth/register")
      .set("Origin", "http://localhost:5173")
      .send({
        email: "Alice@Room.Dev",
        displayName: "Alice",
        password: "LongValidPassword!2026",
      });
    expect(reg.status).toBe(201);
    expect(reg.body.user.email).toBe("alice@room.dev");
    expect(reg.body.accessToken).toBeTruthy();

    const dup = await request(app)
      .post("/api/auth/register")
      .set("Origin", "http://localhost:5173")
      .send({
        email: "alice@room.dev",
        displayName: "Alice 2",
        password: "AnotherValidPassword!2026",
      });
    expect(dup.status).toBe(409);

    const wrongPass = await request(app)
      .post("/api/auth/login")
      .set("Origin", "http://localhost:5173")
      .send({ email: "alice@room.dev", password: "WrongPassword!2026" });
    const unknown = await request(app)
      .post("/api/auth/login")
      .set("Origin", "http://localhost:5173")
      .send({ email: "nobody@room.dev", password: "WrongPassword!2026" });

    expect(wrongPass.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrongPass.body.error.code).toBe("UNAUTHENTICATED");
    expect(unknown.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("rotates refresh tokens, revokes token family on replay, and invalidates access on logout", async () => {
    const reg = await request(app)
      .post("/api/auth/register")
      .set("Origin", "http://localhost:5173")
      .send({
        email: "bob@room.dev",
        displayName: "Bob",
        password: "BobValidPassword!2026",
      });
    expect(reg.status).toBe(201);
    const firstCookie = cookieFrom(reg.headers["set-cookie"]);
    const firstCsrf = reg.body.csrfToken as string;

    const rotated = await request(app)
      .post("/api/auth/refresh")
      .set("Origin", "http://localhost:5173")
      .set("Cookie", firstCookie)
      .set("x-csrf-token", firstCsrf)
      .send({});
    expect(rotated.status).toBe(200);
    const secondCookie = cookieFrom(rotated.headers["set-cookie"]);
    const secondCsrf = rotated.body.csrfToken as string;
    const secondAccess = rotated.body.accessToken as string;
    expect(secondCookie).not.toBe(firstCookie);

    // Replay of first refresh token revokes the entire family
    const replay = await request(app)
      .post("/api/auth/refresh")
      .set("Origin", "http://localhost:5173")
      .set("Cookie", firstCookie)
      .set("x-csrf-token", firstCsrf)
      .send({});
    expect(replay.status).toBe(401);

    // Newer rotated token & access token are now invalid
    const afterReplayRefresh = await request(app)
      .post("/api/auth/refresh")
      .set("Origin", "http://localhost:5173")
      .set("Cookie", secondCookie)
      .set("x-csrf-token", secondCsrf)
      .send({});
    expect(afterReplayRefresh.status).toBe(401);

    const afterReplayMe = await request(app)
      .get("/api/auth/me")
      .set("Origin", "http://localhost:5173")
      .set("Authorization", `Bearer ${secondAccess}`);
    expect(afterReplayMe.status).toBe(401);

    // Fresh login -> logout invalidates access immediately
    const login = await request(app)
      .post("/api/auth/login")
      .set("Origin", "http://localhost:5173")
      .send({ email: "bob@room.dev", password: "BobValidPassword!2026" });
    expect(login.status).toBe(200);
    const loginCookie = cookieFrom(login.headers["set-cookie"]);
    const loginCsrf = login.body.csrfToken as string;
    const loginAccess = login.body.accessToken as string;

    const logout = await request(app)
      .post("/api/auth/logout")
      .set("Origin", "http://localhost:5173")
      .set("Authorization", `Bearer ${loginAccess}`)
      .set("Cookie", loginCookie)
      .set("x-csrf-token", loginCsrf)
      .send({});
    expect(logout.status).toBe(200);

    const meAfterLogout = await request(app)
      .get("/api/auth/me")
      .set("Origin", "http://localhost:5173")
      .set("Authorization", `Bearer ${loginAccess}`);
    expect(meAfterLogout.status).toBe(401);
  });
});

describe("SEC-03 / SEC-06", () => {
  const setup = () => createApp({
    config: loadSecurityConfig({ NODE_ENV: "test", ALLOWED_ORIGINS: "http://localhost:5173" }),
    authService: new AuthService(new InMemoryAuthStore(), { jwtSecret: crypto.randomBytes(32).toString("hex"), issuer: "room-api", audience: "room-client" }),
    audit: () => {},
  });
  const password = "LongValidPassword!2026";
  const post = (app: ReturnType<typeof setup>, path: string, body: object) =>
    request(app).post(path).set("Origin", "http://localhost:5173").send(body);

  it("locks one account after five failures, without affecting another on the same network", async () => {
    const app = setup();
    for (const email of ["a@room.dev", "b@room.dev"]) await post(app, "/api/auth/register", { email, displayName: "User", password });
    for (let i = 0; i < 5; i++) expect((await post(app, "/api/auth/login", { email: "a@room.dev", password: "WrongPassword!2026" })).status).toBe(401);
    const locked = await post(app, "/api/auth/login", { email: "a@room.dev", password });
    expect(locked.status).toBe(429);
    expect(Number(locked.headers["retry-after"])).toBeGreaterThan(0);
    expect((await post(app, "/api/auth/login", { email: "b@room.dev", password })).status).toBe(200);
  });

  it("clears the failure count after a successful login", async () => {
    const app = setup();
    await post(app, "/api/auth/register", { email: "c@room.dev", displayName: "User", password });
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 4; i++) await post(app, "/api/auth/login", { email: "c@room.dev", password: "WrongPassword!2026" });
      expect((await post(app, "/api/auth/login", { email: "c@room.dev", password })).status).toBe(200);
    }
  });

  it("hashes with Argon2id at the required cost and still accepts older scrypt hashes", async () => {
    expect(await hashPassword(password)).toMatch(/^\$argon2id\$v=19\$m=19456,(t=2,p=1)\$/);
    const salt = crypto.randomBytes(16).toString("hex");
    const legacy = `scrypt$16384$8$1$${salt}$${crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex")}`;
    expect(await verifyPassword(legacy, password)).toBe(true);
    expect(await verifyPassword(legacy, "WrongPassword!2026")).toBe(false);
  });
});

it("rejects access and refresh at their exact expiry even with empty Compose overrides", async () => {
  const issued = Date.UTC(2026, 0, 1);
  let time = issued;
  const service = new AuthService(new InMemoryAuthStore(), {
    jwtSecret: crypto.randomBytes(32).toString("hex"),
    issuer: "", audience: "", now: () => new Date(time),
  });
  const session = await service.register({
    email: "expiry@example.test", displayName: "Expiry", password: crypto.randomBytes(24).toString("hex"),
  });
  const claims = JSON.parse(Buffer.from(session.accessToken.split(".")[1]!, "base64url").toString());
  expect(claims).toMatchObject({ iss: "room-api", aud: "room-client" });
  time += 899_000;
  await expect(service.verifyAccessToken(session.accessToken)).resolves.toBeDefined();
  time += 1000;
  await expect(service.verifyAccessToken(session.accessToken)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  time = issued + 604800_000;
  await expect(service.refresh(session.refreshToken)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
});
