import { z } from "zod";
import type { RequestHandler } from "express";
import { AppError } from "./security-errors.js";

const BLOCKED_DISPLAY_WORDS = [
  "fuck",
  "shit",
  "bitch",
  "asshole",
  "bastard",
  "dick",
  "pussy",
  "cunt",
  "whore",
  "slut",
  "faggot",
  "retard",
  "nigger",
  "nigga",
  "kike",
  "chink",
  "spic",
  "cock",
  "porn",
  "nazi",
];

const AVATAR_DATA_URL_REGEX = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

function containsBlockedDisplayWord(input: string): boolean {
  const normalized = input
    .toLowerCase()
    .replace(/0/g, "o")
    .replace(/1|!/g, "i")
    .replace(/3/g, "e")
    .replace(/4|@/g, "a")
    .replace(/5|\$/g, "s")
    .replace(/7/g, "t")
    .replace(/[^a-z]/g, "");
  return BLOCKED_DISPLAY_WORDS.some((word) => normalized.includes(word));
}

const displayNameSchema = z
  .string()
  .trim()
  .min(2)
  .max(50)
  .refine((value) => !containsBlockedDisplayWord(value), "Disallowed display name");

const avatarUrlSchema = z.union([
  z.null(),
  z.string().max(12_000).regex(AVATAR_DATA_URL_REGEX),
]);

export const uuidSchema = z.uuid();
export const mediaTokenRequestSchema = z.strictObject({
  roomName: z.string().trim().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  identity: z.string().trim().regex(/^[a-zA-Z0-9_-]{1,64}$/),
});
export const registrationSchema = z.strictObject({
  email: z.email().max(254).transform((value) => value.toLowerCase()),
  displayName: displayNameSchema,
  // Passwords must not be trimmed, normalized, logged or reflected.
  // Accepts either 8+ chars with uppercase & number, or 15+ char passphrases.
  password: z
    .string()
    .min(8)
    .max(128)
    .refine(
      (value) => value.length >= 15 || (/[A-Z]/.test(value) && /[0-9]/.test(value)),
      "Password does not meet requirements",
    ),
});
export const profileUpdateSchema = z
  .strictObject({
    displayName: displayNameSchema.optional(),
    avatarUrl: avatarUrlSchema.optional(),
  })
  .refine((value) => Object.values(value).some((item) => item !== undefined));
export const createRoomSchema = z.strictObject({
  title: z.string().trim().min(5).max(200),
  description: z.string().trim().max(2000).optional(),
  durationSeconds: z.number().int().min(120).max(1800).default(600),
});
export const joinRoomSchema = z.strictObject({
  inviteCode: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
export const updateRoomSchema = z.strictObject({
  title: z.string().trim().min(5).max(200).optional(),
  description: z.string().trim().max(2000).optional(),
  durationSeconds: z.number().int().min(120).max(1800).optional(),
}).refine((value) => Object.values(value).some((item) => item !== undefined));
export const readySchema = z.strictObject({
  consentVersion: z.string().trim().min(1).max(64),
  ready: z.boolean(),
});
export const emptyBodySchema = z.strictObject({});
export const historyQuerySchema = z.strictObject({
  page: z.string().regex(/^[1-9]\d{0,5}$/).transform(Number).default(1),
  limit: z.string().regex(/^(?:[1-9]|[1-4]\d|50)$/).transform(Number).default(20),
});

export function validateBody<T>(schema: z.ZodType<T>): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) { next(new AppError(400, "INVALID_INPUT")); return; }
    req.body = result.data;
    next();
  };
}

// Query/params are read-only in Express 5: use the returned typed value.
export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new AppError(400, "INVALID_INPUT");
  return result.data;
}

export function parseEvent<T>(schema: z.ZodType<T>, frame: string | Buffer): T {
  if (Buffer.byteLength(frame) > 16 * 1024) throw new AppError(413, "PAYLOAD_TOO_LARGE");
  let value: unknown;
  try { value = JSON.parse(frame.toString()); }
  catch { throw new AppError(400, "INVALID_JSON"); }
  return parseInput(schema, value);
}
