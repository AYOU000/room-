import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalAudioTrack } from "livekit-client";
import { setAuthSession } from "../lib/auth-session";
import { renderRoute } from "../test/render";

vi.mock("../features/debate-room/LiveTranscriptPanel", () => ({
  LiveTranscript: ({ sessionId }: { sessionId: string }) => <section aria-label="Live transcript">transcript for {sessionId}</section>,
}));

vi.mock("livekit-client", () => {
  class Room {
    remoteParticipants = new Map();
    localParticipant = { permissions: {canPublish: true}, trackPublications: new Map(), publishTrack: vi.fn(async () => {}) };
    on() { return this; }
    removeAllListeners() {}
    connect = vi.fn(async () => {});
    disconnect = vi.fn(async () => {});
    startAudio = vi.fn(async () => {});
    static getLocalDevices = vi.fn(async () => []);
  }
  const events = ["TrackPublished", "TrackSubscribed", "TrackUnsubscribed", "ActiveSpeakersChanged", "MediaDevicesChanged",
    "TrackMuted", "TrackUnmuted", "Reconnecting", "Reconnected", "Disconnected"];
  return {
    Room,
    RoomEvent: Object.fromEntries(events.map(e => [e, e])),
    Track: { Source: { Microphone: "microphone" }, Kind: { Audio: "audio" } },
    createLocalAudioTrack: vi.fn(async () => ({ mediaStreamTrack: { readyState: "live" }, stop() {}, isMuted: false, mute: vi.fn(), unmute: vi.fn() })),
  };
});

class FakeSocket {
  static all: FakeSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  constructor() { FakeSocket.all.push(this); }
  send() {}
  close() {}
}

// The server's clock is deliberately years away from the browser's: only endsAt - serverTime may matter.
const serverTime = "2030-01-01T00:00:00.000Z";
const snapshot = (state: string, extra: Record<string, unknown> = {}) => ({
  room: { id: "room-1", creatorId: "creator", title: "Synthetic topic for testing", description: null, durationSeconds: 600 },
  session: { id: "session-1", state, evaluationStatus: "pending", endsAt: "2030-01-01T00:05:00.000Z", serverTime, endReason: null, ...extra },
  participants: [
    { participantId: "creator", slot: 1, ready: true, connection: "connected" },
    { participantId: "guest", slot: 2, ready: true, connection: "connected" },
  ],
});

let current: ReturnType<typeof snapshot>;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url.endsWith("/sessions/session-1/result")) return new Response(JSON.stringify({
    sessionId: "session-1", status: "completed", assessmentNotice: "AI assessment.", evidenceVerification: "disabled",
    rubricVersion: "v0.1", modelId: "test", evaluatedAt: serverTime, claimChecks: [], failureCode: null,
    participantResults: ["creator", "guest"].map((participantId, i) => ({
      participantId, argumentQuality: 20, reasoning: 20, relevance: 20, persuasiveness: 18 + i, total: 78 + i,
      feedback: "State the main claim more clearly.",
    })),
  }));
  if (url.endsWith("/media-token")) return new Response(JSON.stringify({ token: "lk", serverUrl: "wss://media.example", grantMode: "active" }));
  if (url.endsWith("/start")) return new Response(JSON.stringify(current));
  if (url.endsWith("/finish")) { current = snapshot("ended", { endReason: "user_end", serverTime: "2030-01-01T00:01:00.000Z" }); return new Response(JSON.stringify(current)); }
  if (init?.method === "GET" || !init?.method) return new Response(JSON.stringify(current));
  return new Response(null, { status: 204 });
});

describe("DebateRoomPage (live)", () => {
  beforeEach(() => {
    FakeSocket.all = [];
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockClear();
    current = snapshot("active");
    setAuthSession({ userId: "creator", accessToken: "test-token" });
  });
  afterEach(() => { setAuthSession(null); vi.unstubAllGlobals(); });

  it("shows the server-owned timer, joins audio and embeds the live transcript for the session", async () => {
    renderRoute("/room/room-1");
    expect(await screen.findByRole("heading", { level: 1, name: /synthetic topic/i })).toBeInTheDocument();
    await vi.waitFor(() => expect(screen.getByRole("timer")).toHaveTextContent("05:00"));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/sessions/session-1/media-token"), expect.anything()));
    expect(screen.getByRole("region", { name: /live transcript/i })).toHaveTextContent("session-1");
  });

  it("keeps one live microphone through the lobby handoff and releases it on finish", async () => {
    const user = userEvent.setup();
    current = snapshot("waiting");
    const stop = vi.fn();
    vi.mocked(createLocalAudioTrack).mockClear().mockResolvedValueOnce({
      mediaStreamTrack: { readyState: "live" }, stop, isMuted: false,
    } as unknown as Awaited<ReturnType<typeof createLocalAudioTrack>>);
    const { router } = renderRoute("/lobby?room=room-1");
    await user.click(await screen.findByRole("button", { name: "Connect microphone" }));
    await screen.findByText("Microphone connected");
    current = snapshot("active");
    await user.click(screen.getByRole("button", { name: "Start discussion" }));
    await screen.findByRole("button", { name: /end debate/i });
    expect(router.state.location.pathname).toBe("/room/room-1");
    expect(createLocalAudioTrack).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/media-token"))).toHaveLength(1);
    expect(stop).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /end debate/i }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /end debate/i }));
    await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
  });

  it("warns when the opponent drops and the timer keeps running", async () => {
    current = { ...snapshot("active"), participants: [snapshot("active").participants[0]!, { ...snapshot("active").participants[1]!, connection: "disconnected" }] };
    renderRoute("/room/room-1");
    expect(await screen.findByText(/your opponent lost connection/i)).toBeInTheDocument();
  });

  it("asks before finishing, then shows the terminal state and evaluation status", async () => {
    const user = userEvent.setup();
    renderRoute("/room/room-1");
    await user.click(await screen.findByRole("button", { name: /end debate/i }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /end debate/i }));
    expect(await screen.findByRole("heading", { name: /debate ended/i })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/sessions/session-1/finish"), expect.objectContaining({ method: "POST" }));
    expect(screen.getByText("Evaluation pending.")).toBeInTheDocument();
  });

  it("explains a blocked microphone and offers retry", async () => {
    vi.mocked(createLocalAudioTrack).mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
    renderRoute("/room/room-1");
    expect(await screen.findByText(/microphone blocked/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
  });

  it("routes non-active states: waiting goes back to the lobby, unavailable evaluation is stated", async () => {
    current = snapshot("waiting");
    const { unmount } = renderRoute("/room/room-1");
    expect(await screen.findByRole("link", { name: /back to the lobby/i })).toHaveAttribute("href", "/lobby?room=room-1");
    unmount();
    current = snapshot("ended", { endReason: "disconnect", evaluationStatus: "unavailable" });
    renderRoute("/room/room-1");
    expect(await screen.findByRole("heading", { name: /debate interrupted/i })).toBeInTheDocument();
    expect(screen.getByText(/evaluation unavailable/i)).toBeInTheDocument();
    expect(screen.queryByText("Sample evaluation")).toBeNull();
    expect(screen.getByRole("link", { name: "View results" })).toHaveAttribute("href", "/results/session-1");
  });

  it("opens the authenticated result automatically when the ended session completes", async () => {
    vi.mocked(createLocalAudioTrack).mockClear();
    current = snapshot("ended", { endReason: "timer", evaluationStatus: "completed" });
    const { router } = renderRoute("/room/room-1");
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/sessions/session-1/result"));
    expect(router.state.historyAction).toBe("REPLACE");
    expect(await screen.findByRole("heading", { name: /78\/100/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /79\/100/ })).toBeInTheDocument();
    expect(createLocalAudioTrack).not.toHaveBeenCalled();
  });

  it("requires sign-in", () => {
    setAuthSession(null);
    renderRoute("/room/room-1");
    expect(screen.getByText(/sign in to join this debate/i)).toBeInTheDocument();
  });
});
