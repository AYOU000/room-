import { cachedSessions, removeSessionTranscript, removeStaleTranscripts } from "../features/debate-room/transcriptCache";
import { getAuthSession, watchOtherTabs } from "../lib/auth-session";
import { roomRequest, RoomApiError } from "../lib/room-api";
import { useEffect, useState } from "react";
import { Link, Outlet } from "react-router";
import { ApiHealthProvider, apiStatusTone, useApiHealth, type ApiStatus } from "../lib/api-health";
import { getCookie, refreshSessionRequest } from "../lib/auth-api";
import { useAuthSession } from "../lib/auth-session";
import { getInitials } from "../lib/auth-validation";
import { StatusDot } from "./StatusDot";

const statusLabel: Record<ApiStatus, string> = {
  idle: "Connecting to systems",
  checking: "Checking systems",
  online: "Systems operational",
  offline: "Backend offline",
};

function Topbar() {
  const { status } = useApiHealth();
  const session = useAuthSession();

  return (
    <header className="flex h-17 flex-wrap items-center justify-between border-b border-line sm:h-20.5">
      <Link
        to="/"
        aria-label="Room home"
        className="inline-flex items-center gap-2 font-display text-[19px] font-extrabold tracking-[-1.1px] sm:gap-2.5 sm:text-[21px]"
      >
        <span className="grid size-7.75 place-items-center rounded-[10px] bg-ink text-[21px] text-accent sm:size-8.5">
          r.
        </span>
        <span>room</span>
      </Link>

      <p role="status" className="order-last flex w-full items-center justify-center min-[460px]:order-none min-[460px]:w-auto gap-1.5 text-[10px] text-muted sm:gap-2.25 sm:text-xs">
        <StatusDot tone={apiStatusTone[status]} />
        {statusLabel[status]}
      </p>

      <div className="flex items-center gap-3 sm:gap-5">
        {session ? (
          <Link
            to="/account"
            className="inline-flex items-center gap-2 rounded-full border border-line bg-card py-1 pr-3 pl-1 text-[11px] font-bold text-ink transition-colors hover:border-olive-light hover:bg-surface sm:text-xs"
          >
            {session.avatarUrl ? (
              <img
                src={session.avatarUrl}
                alt=""
                className="size-6 rounded-full object-cover"
              />
            ) : (
              <span
                aria-hidden="true"
                className="grid size-6 place-items-center rounded-full bg-ink text-[10px] font-bold text-accent"
              >
                {getInitials(session.displayName, session.email)}
              </span>
            )}
            <span className="max-w-14 truncate min-[460px]:max-w-24">{session.displayName || "Account"}</span>
          </Link>
        ) : (
          <Link
            to="/login"
            className="rounded-full border border-line bg-card px-3.5 py-1.5 text-[11px] font-bold text-ink transition-colors hover:border-olive-light hover:bg-surface sm:text-xs"
          >
            Sign in
          </Link>
        )}

        <Link to="/dashboard" className="group flex items-center gap-1.5 text-[11px] font-bold sm:gap-3 sm:text-[13px]">
          Dashboard
          <span
            aria-hidden="true"
            className="grid size-6.25 place-items-center rounded-full border border-line transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:bg-accent sm:size-7.5"
          >
            ↗
          </span>
        </Link>
      </div>
    </header>
  );
}

function Footer() {
  return (
    <footer className="flex flex-wrap items-center justify-between gap-5 border-t border-line py-5 sm:min-h-21.25 sm:flex-nowrap sm:py-0">
      <Link to="/" className="font-display text-[19px] font-extrabold tracking-[-1px]">
        room<span className="text-olive">.</span>
      </Link>
      <p className="order-3 m-0 w-full text-[10px] text-faint sm:order-0 sm:w-auto">
        Made for thoughtful disagreement.
      </p>
      <span className="text-[10px] font-bold tracking-[0.7px] text-faint">© 2026 ROOM PROJECT</span>
    </footer>
  );
}

export function AppShell() {
  const session = useAuthSession();
  // A reload has to restore the session from its cookie first. Until then, don't render the visitor
  // (sample data) version of a page: it would be swapped out from under whatever the member was typing.
  const [restoring, setRestoring] = useState(() => !getAuthSession() && !!getCookie("room_csrf_token"));
  useEffect(() => {
    if (!restoring) return;
    let current = true;
    void refreshSessionRequest().catch(() => {}).finally(() => { if (current) setRestoring(false); });
    return () => { current = false; };
  }, [restoring]);

  useEffect(() => {
    if (session || restoring) return;
    if (!getCookie("room_csrf_token")) return;
    void refreshSessionRequest();
  }, [session, restoring]);

  const signedInAs = session?.userId;

  // FR-17/18: drop expired copies at startup and while running, and follow sign-outs made in other tabs.
  useEffect(() => {
    removeStaleTranscripts();
    const timer = setInterval(removeStaleTranscripts, 15_000);
    const stopWatching = watchOtherTabs();
    return () => { clearInterval(timer); stopWatching(); };
  }, []);

  // A debate may have ended while this browser was closed: ask the server before keeping its text.
  useEffect(() => {
    if (!signedInAs) return;
    for (const sessionId of cachedSessions(signedInAs)) {
      roomRequest(getAuthSession()!.accessToken, `/sessions/${encodeURIComponent(sessionId)}/transcript`).catch(error => {
        if (error instanceof RoomApiError && [401, 403, 404, 409].includes(error.status)) removeSessionTranscript(sessionId);
      });
    }
  }, [signedInAs]);

  // Access tokens last 15 minutes and a debate can last 30, so renew while signed in.
  useEffect(() => {
    if (!signedInAs) return;
    const timer = setInterval(() => void refreshSessionRequest(), 10 * 60_000);
    return () => clearInterval(timer);
  }, [signedInAs]);

  return (
    <ApiHealthProvider>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded focus:bg-ink focus:px-3 focus:py-2 focus:text-sm focus:text-white"
      >
        Skip to content
      </a>
      <div className="mx-auto w-[calc(100%-36px)] sm:w-[min(1160px,calc(100%-64px))]">
        <Topbar />
        <main id="main">
          {restoring && !session ? <p role="status" className="py-20 text-center text-sm text-muted">Restoring your session…</p> : <Outlet />}
        </main>
        <Footer />
      </div>
    </ApiHealthProvider>
  );
}
