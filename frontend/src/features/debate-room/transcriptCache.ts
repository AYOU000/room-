// FR-16 to FR-18: a short-lived, per-account copy of the live transcript so a reload does not blank the page.
// It is convenience only: the server never reads it back and it is deleted as soon as the debate is over.
import type { TranscriptSegment } from "./types";

const PREFIX = "room_transcript_v1:";
export const CACHE_GRACE_MS = 5 * 60_000;
const MAX_BYTES = 1024 * 1024;
const MAX_SEGMENT_TEXT = 4000;

type Entry = { v: 1; accountId: string; sessionId: string; expiresAt: number; segments: TranscriptSegment[] };

const keyOf = (accountId: string, sessionId: string) => `${PREFIX}${accountId}:${sessionId}`;

// Storage can be blocked, full or absent. None of that may interrupt the debate.
function keys(): string[] {
  try {
    return Object.keys(window.localStorage).filter(key => key.startsWith(PREFIX));
  } catch {
    return [];
  }
}

function remove(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Nothing can be stored either, so there is nothing left behind.
  }
}

function validSegment(value: unknown): value is TranscriptSegment {
  const line = value as Partial<TranscriptSegment> | null;
  return !!line && typeof line.segmentId === "string" && typeof line.participantId === "string" &&
    Number.isSafeInteger(line.revision) && Number.isSafeInteger(line.startMs) && Number.isSafeInteger(line.endMs) &&
    typeof line.isFinal === "boolean" && typeof line.text === "string" && line.text.length <= MAX_SEGMENT_TEXT;
}

/** Returns the entry only if it is well formed, unexpired and filed under its own account and session. */
function parse(key: string): Entry | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw || raw.length > MAX_BYTES) return null;
    const entry = JSON.parse(raw) as Partial<Entry>;
    if (entry?.v !== 1 || typeof entry.accountId !== "string" || typeof entry.sessionId !== "string" ||
        keyOf(entry.accountId, entry.sessionId) !== key || typeof entry.expiresAt !== "number" ||
        !(entry.expiresAt > Date.now()) || !Array.isArray(entry.segments) || !entry.segments.every(validSegment)) return null;
    return entry as Entry;
  } catch {
    return null;
  }
}

export function readTranscript(accountId: string, sessionId: string): TranscriptSegment[] | null {
  const key = keyOf(accountId, sessionId);
  const entry = parse(key);
  if (!entry) remove(key);
  return entry?.segments ?? null;
}

/** Returns false when no copy could be kept, so the page can say so. */
export function writeTranscript(accountId: string, sessionId: string, expiresAt: number, segments: TranscriptSegment[]): boolean {
  const key = keyOf(accountId, sessionId);
  try {
    const value = JSON.stringify({ v: 1, accountId, sessionId, expiresAt, segments } satisfies Entry);
    if (new Blob([value]).size > MAX_BYTES) return false; // keep what already fits, stop growing
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    remove(key);
    return false;
  }
}

export function removeSessionTranscript(sessionId: string) {
  keys().filter(key => key.endsWith(`:${sessionId}`)).forEach(remove);
}

export function removeAllTranscripts() {
  keys().forEach(remove);
}

export function removeOtherAccounts(accountId: string) {
  keys().filter(key => !key.startsWith(`${PREFIX}${accountId}:`)).forEach(remove);
}

export function removeStaleTranscripts() {
  keys().filter(key => !parse(key)).forEach(remove);
}

export function cachedSessions(accountId: string): string[] {
  return keys().map(parse).filter((entry): entry is Entry => entry?.accountId === accountId).map(entry => entry.sessionId);
}
