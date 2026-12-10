import crypto from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "./security-errors.js";
import { uuidSchema } from "./security-validation.js";

const SCRYPT_KEYLEN = 64;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;

// Minimum Argon2id parameters: 19 MiB (19456 KiB) memory, 2 iterations, parallelism 1
export const ARGON2ID_OPTIONS = {
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

interface Argon2Like {
  argon2id: number;
  hash(plain: string | Buffer, options?: {
    type?: number;
    memoryCost?: number;
    timeCost?: number;
    parallelism?: number;
  }): Promise<string>;
  verify(digest: string, plain: string | Buffer): Promise<boolean>;
}

let argon2Cache: Argon2Like | null | undefined;

async function loadArgon2(): Promise<Argon2Like | null> {
  if (argon2Cache !== undefined) return argon2Cache;
  try {
    const specifier = "argon2";
    const dynamicImport = new Function("m", "return import(m)") as (m: string) => Promise<unknown>;
    const raw = (await dynamicImport(specifier)) as Argon2Like & { default?: Argon2Like };
    argon2Cache = raw.argon2id !== undefined ? raw : (raw.default ?? null);
  } catch {
    argon2Cache = null;
  }
  return argon2Cache;
}

function deriveScrypt(
  password: string,
  salt: string,
  keylen: number,
  options: crypto.ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, options, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(derivedKey);
    });
  });
}

export interface PublicUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  createdAt: string;
}

export interface AuthSessionResult {
  user: PublicUser;
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export interface StoredUserRecord {
  id: string;
  emailNormalized: string | null;
  displayName: string | null;
  avatarUrl?: string | null;
  passwordHash: string | null;
  createdAt: Date;
}

export interface StoredRefreshTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
  usedAt: Date | null;
  revokedAt: Date | null;
  replacedById: string | null;
}

export interface AuthStore {
  createUser(data: { emailNormalized: string; displayName: string; passwordHash: string }): Promise<StoredUserRecord>;
  findUserByEmail(emailNormalized: string): Promise<StoredUserRecord | null>;
  findUserById(id: string): Promise<StoredUserRecord | null>;
  updateUser?(
    id: string,
    data: { displayName?: string; avatarUrl?: string | null },
  ): Promise<StoredUserRecord | null>;
  createRefreshToken(data: {
    userId: string;
    tokenHash: string;
    familyId: string;
    expiresAt: Date;
  }): Promise<StoredRefreshTokenRecord>;
  findRefreshTokenByHash(tokenHash: string): Promise<StoredRefreshTokenRecord | null>;
  rotateRefreshToken(params: {
    oldTokenId: string;
    userId: string;
    familyId: string;
    newTokenHash: string;
    newExpiresAt: Date;
    now: Date;
  }): Promise<StoredRefreshTokenRecord>;
  revokeFamily(familyId: string, now: Date): Promise<void>;
  isFamilyRevoked(familyId: string): Promise<boolean>;
}

export class PrismaAuthStore implements AuthStore {
  constructor(private readonly prisma: PrismaClient) {}

  async createUser(data: { emailNormalized: string; displayName: string; passwordHash: string }): Promise<StoredUserRecord> {
    try {
      return await this.prisma.user.create({ data });
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
      if (code === "P2002") throw new AppError(409, "STATE_CONFLICT");
      throw error;
    }
  }

  async findUserByEmail(emailNormalized: string): Promise<StoredUserRecord | null> {
    return this.prisma.user.findUnique({ where: { emailNormalized } });
  }

  async findUserById(id: string): Promise<StoredUserRecord | null> {
    return this.prisma.user.findUnique({ where: { id } });
  }

  async updateUser(
    id: string,
    data: { displayName?: string; avatarUrl?: string | null },
  ): Promise<StoredUserRecord | null> {
    const updateData: { displayName?: string; avatarUrl?: string | null } = {};
    if (data.displayName !== undefined) updateData.displayName = data.displayName;
    if (data.avatarUrl !== undefined) updateData.avatarUrl = data.avatarUrl;
    try {
      return await this.prisma.user.update({ where: { id }, data: updateData });
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
      if (code === "P2025") return null;
      throw error;
    }
  }

  async createRefreshToken(data: {
    userId: string;
    tokenHash: string;
    familyId: string;
    expiresAt: Date;
  }): Promise<StoredRefreshTokenRecord> {
    return this.prisma.refreshToken.create({ data });
  }

  async findRefreshTokenByHash(tokenHash: string): Promise<StoredRefreshTokenRecord | null> {
    return this.prisma.refreshToken.findUnique({ where: { tokenHash } });
  }

  async rotateRefreshToken(params: {
    oldTokenId: string;
    userId: string;
    familyId: string;
    newTokenHash: string;
    newExpiresAt: Date;
    now: Date;
  }): Promise<StoredRefreshTokenRecord> {
    return this.prisma.$transaction(async (tx) => {
      const next = await tx.refreshToken.create({
        data: {
          userId: params.userId,
          tokenHash: params.newTokenHash,
          familyId: params.familyId,
          expiresAt: params.newExpiresAt,
        },
      });
      await tx.refreshToken.update({
        where: { id: params.oldTokenId },
        data: { usedAt: params.now, replacedById: next.id },
      });
      return next;
    });
  }

  async revokeFamily(familyId: string, now: Date): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: now },
    });
  }

  async isFamilyRevoked(familyId: string): Promise<boolean> {
    const active = await this.prisma.refreshToken.findFirst({
      where: { familyId, revokedAt: null },
      select: { id: true },
    });
    return !active;
  }
}

let dummyHashPromise: Promise<string> | null = null;

export async function hashPassword(password: string): Promise<string> {
  const argon2 = await loadArgon2();
  if (argon2) {
    return argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: ARGON2ID_OPTIONS.memoryCost,
      timeCost: ARGON2ID_OPTIONS.timeCost,
      parallelism: ARGON2ID_OPTIONS.parallelism,
    });
  }

  const salt = crypto.randomBytes(16).toString("hex");
  const derived = await deriveScrypt(password, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS);
  return `scrypt$${SCRYPT_PARAMS.N}$${SCRYPT_PARAMS.r}$${SCRYPT_PARAMS.p}$${salt}$${derived.toString("hex")}`;
}

export async function verifyPassword(storedHash: string | null, password: string): Promise<boolean> {
  if (!storedHash) {
    if (!dummyHashPromise) dummyHashPromise = hashPassword("room-dummy-timing-guard-password-2026");
    const dummy = await dummyHashPromise;
    await verifyPassword(dummy, password);
    return false;
  }

  if (storedHash.startsWith("$argon2")) {
    const argon2 = await loadArgon2();
    if (!argon2) return false;
    try {
      return await argon2.verify(storedHash, password);
    } catch {
      return false;
    }
  }

  const parts = storedHash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, nStr, rStr, pStr, salt, expectedHex] = parts;
  if (!nStr || !rStr || !pStr || !salt || !expectedHex) return false;
  const derived = await deriveScrypt(password, salt, SCRYPT_KEYLEN, {
    N: Number(nStr),
    r: Number(rStr),
    p: Number(pStr),
  });
  const expected = Buffer.from(expectedHex, "hex");
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

export function hashRefreshToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function generateRefreshToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  return { rawToken, tokenHash: hashRefreshToken(rawToken) };
}

function toPublicUser(row: StoredUserRecord): PublicUser {
  return {
    id: row.id,
    email: row.emailNormalized ?? "",
    displayName: row.displayName ?? "Participant",
    avatarUrl: row.avatarUrl ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export interface AuthServiceOptions {
  jwtSecret: string;
  issuer?: string;
  audience?: string;
  accessTtlSeconds?: number;
  refreshTtlSeconds?: number;
  now?: () => Date;
}

export class AuthService {
  private readonly secretKey: Uint8Array;
  private readonly issuer: string;
  private readonly audience: string;
  private readonly accessTtlSeconds: number;
  private readonly refreshTtlSeconds: number;
  private readonly now: () => Date;

  constructor(private readonly store: AuthStore, options: AuthServiceOptions) {
    if (options.jwtSecret.length < 32) {
      throw new Error("AUTH_JWT_SECRET must be at least 32 characters");
    }
    this.secretKey = new TextEncoder().encode(options.jwtSecret);
    this.issuer = options.issuer ?? "room-api";
    this.audience = options.audience ?? "room-client";
    this.accessTtlSeconds = options.accessTtlSeconds ?? 900;
    this.refreshTtlSeconds = options.refreshTtlSeconds ?? 604800;
    this.now = options.now ?? (() => new Date());
  }

  async register(input: { email: string; displayName: string; password: string }): Promise<AuthSessionResult> {
    const emailNormalized = input.email.trim().toLowerCase();
    const existing = await this.store.findUserByEmail(emailNormalized);
    if (existing) throw new AppError(409, "STATE_CONFLICT");

    const passwordHash = await hashPassword(input.password);
    const user = await this.store.createUser({
      emailNormalized,
      displayName: input.displayName.trim(),
      passwordHash,
    });
    return this.issueSession(user);
  }

  async login(input: { email: string; password: string }): Promise<AuthSessionResult> {
    const emailNormalized = input.email.trim().toLowerCase();
    const user = await this.store.findUserByEmail(emailNormalized);
    const valid = await verifyPassword(user?.passwordHash ?? null, input.password);
    if (!user || !valid) {
      throw new AppError(401, "UNAUTHENTICATED");
    }
    return this.issueSession(user);
  }

  async refresh(rawRefreshToken: string): Promise<AuthSessionResult> {
    const currentNow = this.now();
    const tokenHash = hashRefreshToken(rawRefreshToken);
    const stored = await this.store.findRefreshTokenByHash(tokenHash);
    if (!stored) throw new AppError(401, "UNAUTHENTICATED");

    if (stored.usedAt !== null || stored.revokedAt !== null) {
      await this.store.revokeFamily(stored.familyId, currentNow);
      throw new AppError(401, "UNAUTHENTICATED");
    }

    if (stored.expiresAt <= currentNow) {
      await this.store.revokeFamily(stored.familyId, currentNow);
      throw new AppError(401, "UNAUTHENTICATED");
    }

    const user = await this.store.findUserById(stored.userId);
    if (!user) throw new AppError(401, "UNAUTHENTICATED");

    const next = generateRefreshToken();
    const nextExpiresAt = new Date(currentNow.getTime() + this.refreshTtlSeconds * 1000);
    await this.store.rotateRefreshToken({
      oldTokenId: stored.id,
      userId: user.id,
      familyId: stored.familyId,
      newTokenHash: next.tokenHash,
      newExpiresAt: nextExpiresAt,
      now: currentNow,
    });

    const { accessToken, accessTokenExpiresAt } = await this.signAccessToken(user.id, stored.familyId);
    return {
      user: toPublicUser(user),
      accessToken,
      accessTokenExpiresAt,
      refreshToken: next.rawToken,
      refreshExpiresAt: nextExpiresAt,
    };
  }

  async logout(params: { rawRefreshToken?: string; familyId?: string }): Promise<void> {
    const currentNow = this.now();
    let familyId = params.familyId;
    if (!familyId && params.rawRefreshToken) {
      const stored = await this.store.findRefreshTokenByHash(hashRefreshToken(params.rawRefreshToken));
      familyId = stored?.familyId;
    }
    if (familyId) {
      await this.store.revokeFamily(familyId, currentNow);
    }
  }

  async verifyAccessToken(token: string): Promise<{ userId: string; familyId: string }> {
    try {
      const { payload } = await jwtVerify(token, this.secretKey, {
        issuer: this.issuer,
        audience: this.audience,
        algorithms: ["HS256"],
        requiredClaims: ["sub", "exp", "iat"],
      });
      const userId = uuidSchema.parse(payload.sub);
      const familyId = uuidSchema.parse(payload.sid);
      const revoked = await this.store.isFamilyRevoked(familyId);
      if (revoked) throw new AppError(401, "UNAUTHENTICATED");
      return { userId, familyId };
    } catch {
      throw new AppError(401, "UNAUTHENTICATED");
    }
  }

  async getUserById(userId: string): Promise<PublicUser> {
    const user = await this.store.findUserById(userId);
    if (!user) throw new AppError(401, "UNAUTHENTICATED");
    return toPublicUser(user);
  }

  async updateProfile(
    userId: string,
    input: { displayName?: string; avatarUrl?: string | null },
  ): Promise<PublicUser> {
    if (!this.store.updateUser) {
      throw new AppError(503, "SERVICE_UNAVAILABLE");
    }
    const patch: { displayName?: string; avatarUrl?: string | null } = {};
    if (input.displayName !== undefined) patch.displayName = input.displayName.trim();
    if (input.avatarUrl !== undefined) patch.avatarUrl = input.avatarUrl;
    const updated = await this.store.updateUser(userId, patch);
    if (!updated) throw new AppError(401, "UNAUTHENTICATED");
    return toPublicUser(updated);
  }

  private async issueSession(user: StoredUserRecord): Promise<AuthSessionResult> {
    const currentNow = this.now();
    const familyId = crypto.randomUUID();
    const refresh = generateRefreshToken();
    const refreshExpiresAt = new Date(currentNow.getTime() + this.refreshTtlSeconds * 1000);

    await this.store.createRefreshToken({
      userId: user.id,
      tokenHash: refresh.tokenHash,
      familyId,
      expiresAt: refreshExpiresAt,
    });

    const { accessToken, accessTokenExpiresAt } = await this.signAccessToken(user.id, familyId);
    return {
      user: toPublicUser(user),
      accessToken,
      accessTokenExpiresAt,
      refreshToken: refresh.rawToken,
      refreshExpiresAt,
    };
  }

  private async signAccessToken(userId: string, familyId: string): Promise<{
    accessToken: string;
    accessTokenExpiresAt: string;
  }> {
    const currentNow = this.now();
    const iat = Math.floor(currentNow.getTime() / 1000);
    const exp = iat + this.accessTtlSeconds;

    const accessToken = await new SignJWT({ sid: familyId })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(userId)
      .setIssuer(this.issuer)
      .setAudience(this.audience)
      .setJti(crypto.randomUUID())
      .setIssuedAt(iat)
      .setExpirationTime(exp)
      .sign(this.secretKey);

    return {
      accessToken,
      accessTokenExpiresAt: new Date(exp * 1000).toISOString(),
    };
  }
}
