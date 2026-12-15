import { API_URL } from "./config";
import {
  getAuthSession,
  getStoredAvatar,
  setAuthSession,
  setStoredAvatar,
  updateAuthSession,
  type AuthSession,
} from "./auth-session";

export type AuthUser = {
  id: string;
  email: string;
  displayName: string;
  avatarUrl?: string | null;
};

export type AuthErrorField = "email" | "password" | "displayName" | "avatar";

export class AuthApiError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
    public readonly field?: AuthErrorField,
  ) {
    super(message);
    this.name = "AuthApiError";
  }
}

export function getCookie(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const match = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
}

function parseErrorPayload(data: unknown): { code: string; rawMessage?: string } {
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    if (obj.error && typeof obj.error === "object") {
      const nested = obj.error as Record<string, unknown>;
      return {
        code: typeof nested.code === "string" ? nested.code : "REQUEST_FAILED",
        rawMessage: typeof nested.message === "string" ? nested.message : undefined,
      };
    }
    return {
      code: typeof obj.code === "string" ? obj.code : "REQUEST_FAILED",
      rawMessage:
        typeof obj.message === "string"
          ? obj.message
          : typeof obj.error === "string"
            ? obj.error
            : undefined,
    };
  }
  return { code: "REQUEST_FAILED" };
}

function mapAuthError(
  data: unknown,
  status: number,
  context: "login" | "register" | "profile" | "refresh",
): AuthApiError {
  const { code, rawMessage } = parseErrorPayload(data);

  if (code === "ORIGIN_NOT_ALLOWED") {
    return new AuthApiError(
      "Connection blocked by server origin policy. Make sure this URL is in ALLOWED_ORIGINS.",
      code,
      status,
    );
  }
  if (code === "CSRF_INVALID") {
    return new AuthApiError(
      "Your security token expired. Refresh the page and try again.",
      code,
      status,
    );
  }
  if (code === "RATE_LIMITED" || status === 429) {
    return new AuthApiError(
      "Too many attempts in a short time. Wait a minute before trying again.",
      code,
      status,
    );
  }

  if (
    context === "register" &&
    (status === 409 || code === "STATE_CONFLICT" || code === "EMAIL_ALREADY_EXISTS" || code === "CONFLICT")
  ) {
    return new AuthApiError(
      "An account with this email already exists. Try signing in instead.",
      "EMAIL_ALREADY_EXISTS",
      status,
      "email",
    );
  }

  if (
    context === "login" &&
    (status === 401 || code === "UNAUTHENTICATED" || code === "INVALID_CREDENTIALS")
  ) {
    return new AuthApiError(
      "Incorrect email or password. Double-check your details and try again.",
      "INVALID_CREDENTIALS",
      status,
      "password",
    );
  }

  if (status === 400 || code === "VALIDATION_ERROR") {
    const lower = (rawMessage || "").toLowerCase();
    if (lower.includes("email")) {
      return new AuthApiError("Enter a valid email address.", code, status, "email");
    }
    if (lower.includes("password")) {
      return new AuthApiError(
        "Password does not meet security requirements (8+ chars, uppercase letter, and number).",
        code,
        status,
        "password",
      );
    }
    if (lower.includes("display") || lower.includes("name")) {
      return new AuthApiError(
        "Display name must be 2-50 valid characters.",
        code,
        status,
        "displayName",
      );
    }
    return new AuthApiError(
      rawMessage || "Some fields are invalid. Review the highlighted inputs.",
      code,
      status,
    );
  }

  if (status >= 500) {
    return new AuthApiError(
      "The authentication server encountered an issue. Please try again in a moment.",
      code,
      status,
    );
  }

  return new AuthApiError(rawMessage || `Request failed (${status}).`, code, status);
}

function buildSession(accessToken: string, user: Partial<AuthUser> & { id: string }): AuthSession {
  const storedAvatar = getStoredAvatar(user.id);
  const resolvedAvatar = user.avatarUrl !== undefined ? user.avatarUrl : storedAvatar;
  if (user.avatarUrl) {
    setStoredAvatar(user.id, user.avatarUrl);
  }
  return {
    userId: String(user.id),
    accessToken,
    email: user.email,
    displayName: user.displayName,
    avatarUrl: resolvedAvatar,
  };
}

export async function fetchMeRequest(accessToken: string): Promise<AuthUser> {
  const res = await fetch(`${API_URL}/api/auth/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    credentials: "include",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.user?.id) {
    throw mapAuthError(data, res.status, "profile");
  }
  return data.user as AuthUser;
}

export async function loginRequest(input: { email: string; password: string }): Promise<AuthSession> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        email: input.email.trim().toLowerCase(),
        password: input.password,
      }),
    });
  } catch {
    throw new AuthApiError("Could not reach the server. Check that the backend is running.", "NETWORK_ERROR", 0);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw mapAuthError(data, res.status, "login");
  }

  const accessToken = String(data.accessToken);
  const user: AuthUser = data.user?.id ? data.user : await fetchMeRequest(accessToken);
  const next = buildSession(accessToken, user);
  setAuthSession(next);
  return next;
}

export async function registerRequest(input: {
  email: string;
  displayName: string;
  password: string;
  avatarUrl?: string | null;
}): Promise<AuthSession> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        email: input.email.trim().toLowerCase(),
        displayName: input.displayName.trim(),
        password: input.password,
      }),
    });
  } catch {
    throw new AuthApiError("Could not reach the server. Check that the backend is running.", "NETWORK_ERROR", 0);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw mapAuthError(data, res.status, "register");
  }

  const accessToken = String(data.accessToken);
  const user: AuthUser = data.user?.id ? data.user : await fetchMeRequest(accessToken);

  if (input.avatarUrl) {
    setStoredAvatar(user.id, input.avatarUrl);
    // Sync avatar to DB when PATCH /api/auth/me is enabled on the backend.
    await updateProfileRequest(accessToken, { avatarUrl: input.avatarUrl }).catch(() => null);
  }

  const next = buildSession(accessToken, {
    ...user,
    avatarUrl: input.avatarUrl ?? user.avatarUrl ?? null,
  });
  setAuthSession(next);
  return next;
}

let refreshing: Promise<AuthSession | null> | null = null;

/**
 * FR-03: refresh calls are serialized. The server revokes the whole token family when a rotated refresh
 * token is presented twice, so concurrent callers share one request and tabs take turns through a lock.
 */
export function refreshSessionRequest(): Promise<AuthSession | null> {
  refreshing ??= (async () => {
    const original = getAuthSession();
    const rotate = () => rotateSession(original);
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    return locks ? await locks.request("room-session-refresh", rotate) : await rotate();
  })().finally(() => { refreshing = null; });
  return refreshing;
}

async function rotateSession(original: AuthSession | null): Promise<AuthSession | null> {
  if (getAuthSession() !== original) return null;
  const csrfToken = getCookie("room_csrf_token");
  if (!csrfToken) return null;

  try {
    const res = await fetch(`${API_URL}/api/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": csrfToken },
      credentials: "include",
      body: "{}",
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => ({}));
    if (!data?.accessToken) return null;

    const accessToken = String(data.accessToken);
    const user: AuthUser | null = data.user?.id
      ? (data.user as AuthUser)
      : await fetchMeRequest(accessToken).catch(() => null);
    if (!user?.id) return null;

    const next = buildSession(accessToken, user);
    // Signed out meanwhile, or another tab signed a different account into the shared cookie: keep this tab as is.
    if (getAuthSession() !== original || (original && original.userId !== next.userId)) return null;
    setAuthSession(next);
    return next;
  } catch {
    return null;
  }
}

export async function updateProfileRequest(
  accessToken: string,
  patch: { displayName?: string; avatarUrl?: string | null },
): Promise<{ syncedToDatabase: boolean; user?: AuthUser }> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/auth/me`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      credentials: "include",
      body: JSON.stringify(patch),
    });
  } catch {
    throw new AuthApiError("Network error while saving your profile.", "NETWORK_ERROR", 0);
  }

  // Graceful fallback if PATCH /api/auth/me hasn't been added to backend yet.
  if (res.status === 404 || res.status === 405) {
    updateAuthSession(patch);
    return { syncedToDatabase: false };
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw mapAuthError(data, res.status, "profile");
  }

  const updated = data?.user as AuthUser | undefined;
  if (updated) {
    if (updated.avatarUrl !== undefined) {
      setStoredAvatar(updated.id, updated.avatarUrl);
    }
    updateAuthSession({
      displayName: updated.displayName,
      email: updated.email,
      avatarUrl: updated.avatarUrl,
    });
  } else {
    updateAuthSession(patch);
  }
  return { syncedToDatabase: true, user: updated };
}

export async function logoutRequest(accessToken?: string): Promise<void> {
  const csrfToken = getCookie("room_csrf_token");
  try {
    await fetch(`${API_URL}/api/auth/logout`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...(csrfToken ? { "x-csrf-token": csrfToken } : {}),
      },
      credentials: "include",
      body: "{}",
    });
  } catch {
    // Always clear local session state even if network call fails.
  } finally {
    setAuthSession(null);
  }
}
