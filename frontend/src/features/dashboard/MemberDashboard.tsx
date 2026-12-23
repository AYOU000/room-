import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { AuthSession } from "../../lib/auth-session";
import { roomRequest, RoomApiError, type RoomSnapshot } from "../../lib/room-api";
import type { HistoryPage } from "../history/types";
import { CreateRoomCard } from "./CreateRoomCard";
import { JoinRoomCard } from "./JoinRoomCard";
import { RecentDebates } from "./RecentDebates";
import { StatsSummary } from "./StatsSummary";
import type { CreateRoomInput, CreateRoomResult, DashboardStats, JoinRoomResult, RecentDebate } from "./types";

const PAGE = 100; // the history API's largest page

function statsFrom(history: HistoryPage): DashboardStats {
  const done = history.entries.filter(entry => entry.status === "completed");
  const scores = history.entries.flatMap(entry => (entry.scores ? [entry.scores.you] : []));
  return {
    totalDebates: history.totalEntries,
    completedDebates: done.length,
    averageScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    minutesDebated: done.reduce((sum, entry) => sum + entry.durationMinutes, 0),
  };
}

export function MemberDashboard({ auth }: { auth: AuthSession }) {
  const [history, setHistory] = useState<HistoryPage | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    roomRequest<HistoryPage>(auth.accessToken, `/history?view=frontend&page=1&limit=${PAGE}`, "GET", undefined, controller.signal)
      .then(data => { if (!controller.signal.aborted) setHistory(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- remounted per account

  async function create(input: CreateRoomInput): Promise<CreateRoomResult> {
    const room = await roomRequest<RoomSnapshot>(auth.accessToken, "/rooms", "POST",
      { title: input.topic, description: input.description, durationSeconds: input.durationMinutes * 60 });
    return { inviteCode: room.inviteCode!, expiresAt: "", roomId: room.room.id };
  }

  async function join(code: string): Promise<JoinRoomResult> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(code)) return { ok: false, reason: "invalid" };
    try {
      const room = await roomRequest<RoomSnapshot>(auth.accessToken, "/rooms/join", "POST", { inviteCode: code });
      return { ok: true, roomId: room.room.id };
    } catch (error) {
      if (error instanceof RoomApiError && error.code === "ROOM_FULL") return { ok: false, reason: "full" };
      if (error instanceof RoomApiError && error.code === "INVITE_INVALID") return { ok: false, reason: "invalid" };
      throw error;
    }
  }

  const recent: RecentDebate[] = history?.entries.slice(0, 5) ?? [];

  return (
    <div className="grid gap-5 pt-10 pb-14 sm:pt-13.5 sm:pb-21.25">
      <header className="flex flex-wrap items-center justify-between gap-4 pb-2">
        <h1 className="page-title min-w-0 [overflow-wrap:anywhere]">
          Welcome back{auth.displayName ? `, ${auth.displayName}` : ""}<span className="text-olive">.</span>
        </h1>
        <Link to="/lobby" className="lobby-link">Open live room lobby →</Link>
      </header>
      {failed && <p role="alert" className="text-sm text-danger">Couldn't load your history. Reload to try again.</p>}
      {!history && !failed && <p role="status" className="text-sm text-muted">Loading your debates…</p>}
      {history && <StatsSummary stats={statsFrom(history)} />}
      {history && history.totalEntries > PAGE && (
        <p className="text-label text-muted">Completed, score and time figures cover your latest {PAGE} debates.</p>
      )}
      <div className="grid items-start gap-5 tab:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <CreateRoomCard onCreate={create} />
        <JoinRoomCard onJoin={join} caseSensitive />
      </div>
      {history && <RecentDebates debates={recent} />}
    </div>
  );
}
