import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalAudioTrack } from "livekit-client";
import { setAuthSession } from "../lib/auth-session";
import { renderRoute } from "../test/render";

vi.mock("livekit-client", () => {
  class Room {
    remoteParticipants = new Map();
    localParticipant = { publishTrack: vi.fn(async () => {}) };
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
  if (url.endsWith("/media-token")) return new Response(JSON.stringify({ token: "lk", serverUrl: "wss://media.example", grantMode: "active" }));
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

  it("shows the server-owned timer, joins audio and renders transcript revisions without duplicates", async () => {
    renderRoute("/room/room-1");
    expect(await screen.findByRole("heading", { level: 1, name: /synthetic topic/i })).toBeInTheDocument();
    await vi.waitFor(() => expect(screen.getByRole("timer")).toHaveTextContent("05:00"));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/sessions/session-1/media-token"), expect.anything()));

    const socket = FakeSocket.all[0]!;
    const rev = (sequence: number, revision: number, text: string) => act(() => socket.onmessage!({ data: JSON.stringify({
      session_id: "session-1", type: "transcript.revision", sequence,
      payload: { segment_id: "s1", revision, participant_id: "guest", start_ms: 0, end_ms: 800, text, is_final: false } }) }));
    rev(1, 1, "hello");
    rev(2, 2, "hello there");
    rev(3, 2, "hello there"); // replayed on reconnect
    rev(4, 1, "hello");       // late
    const transcript = screen.getByRole("region", { name: /live transcript/i });
    // Interim text renders with a trailing ellipsis; exactly one row, showing the newest revision.
    expect(within(transcript).getAllByText("hello there…")).toHaveLength(1);
    expect(within(transcript).queryByText("hello…")).toBeNull();
    expect(within(transcript).getAllByRole("listitem")).toHaveLength(1);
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
    expect(screen.queryByRole("region", { name: /live transcript/i })).toBeNull();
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
  });

  it("requires sign-in", () => {
    setAuthSession(null);
    renderRoute("/room/room-1");
    expect(screen.getByText(/sign in to join this debate/i)).toBeInTheDocument();
  });
});
