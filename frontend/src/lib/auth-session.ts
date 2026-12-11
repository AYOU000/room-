import { useSyncExternalStore } from "react";
import { removeAllTranscripts, removeOtherAccounts } from "../features/debate-room/transcriptCache";
import { announce, listen } from "./cleanup-channel";

export type AuthSession = {
  userId: string;
  accessToken: string;
  email?: string;
  displayName?: string;
  avatarUrl?: string | null;
};

let session: AuthSession | null = null;
const listeners = new Set<() => void>();

const AVATAR_STORAGE_PREFIX = "room_avatar_v1:";

function notify() {
  listeners.forEach((listener) => listener());
}

/** Login/refresh owner supplies verified-session metadata; never persist credentials. */
export function setAuthSession(next: AuthSession | null) {
  const previous = session?.userId ?? null;
  const userId = next?.userId ?? null;
  session = next;
  if (previous !== userId) {
    // Signing out or switching account deletes every cached transcript, here and in other tabs.
    if (previous) removeAllTranscripts();
    if (userId) removeOtherAccounts(userId);
    announce({ type: "account", userId, previous });
  }
  notify();
}

/** Another tab signed out or signed in as someone else, which also replaced the shared cookie. */
export function watchOtherTabs() {
  return listen(({ userId, previous }) => {
    if (!session || userId === session.userId || (userId === null && previous !== session.userId)) return;
    session = null;
    removeAllTranscripts();
    notify();
  });
}

export function updateAuthSession(patch: Partial<AuthSession>) {
  if (!session) return;
  session = { ...session, ...patch };
  notify();
}

export function getAuthSession(): AuthSession | null {
  return session;
}

/**
 * Access tokens are replaced every few minutes. Long-lived work (polling, sockets, audio) was started with
 * an older string, so it asks for the newest one at the moment of use instead of restarting.
 */
export function freshToken(fallback: string): string {
  return session?.accessToken ?? fallback;
}

export function useAuthSession() {
  return useSyncExternalStore(
    (callback) => {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
    () => session,
    () => null,
  );
}

export function getStoredAvatar(userId: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(`${AVATAR_STORAGE_PREFIX}${userId}`);
  } catch {
    return null;
  }
}

export function setStoredAvatar(userId: string, avatarUrl: string | null): void {
  if (typeof window === "undefined") return;
  try {
    const key = `${AVATAR_STORAGE_PREFIX}${userId}`;
    if (avatarUrl) {
      window.localStorage.setItem(key, avatarUrl);
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}
