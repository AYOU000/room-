import { render, screen, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setAuthSession } from "../../lib/auth-session";
import { LiveTranscript } from "./LiveTranscriptPanel";
import { readTranscript, removeSessionTranscript, removeStaleTranscripts, writeTranscript } from "./transcriptCache";

const line = { segmentId: "s1", revision: 0, participantId: "alice", startMs: 0, endMs: 10, text: "<img src=x>", isFinal: true };
const later = () => Date.now() + 60_000;
const stored = () => Object.keys(localStorage).filter(k => k.startsWith("room_transcript"));

describe("temporary transcript cache (FR-16 to FR-18)", () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { setAuthSession(null); localStorage.clear(); });

  it("restores only for the same account and session", () => {
    writeTranscript("alice", "one", later(), [line]);
    expect(readTranscript("alice", "one")).toEqual([line]);
    expect(readTranscript("bob", "one")).toBeNull();
    expect(readTranscript("alice", "two")).toBeNull();
  });

  it("deletes expired, forged and malformed entries", () => {
    writeTranscript("alice", "old", Date.now() - 1, [line]);
    localStorage.setItem("room_transcript_v1:alice:junk", "{not json");
    localStorage.setItem("room_transcript_v1:alice:moved", JSON.stringify({ v: 1, accountId: "bob", sessionId: "moved", expiresAt: later(), segments: [] }));
    writeTranscript("alice", "good", later(), [line]);
    removeStaleTranscripts();
    expect(stored()).toEqual(["room_transcript_v1:alice:good"]);
  });

  it("deletes on session end, sign-out and account switch", () => {
    setAuthSession({ userId: "alice", accessToken: "t" });
    writeTranscript("alice", "one", later(), [line]);
    removeSessionTranscript("one");
    expect(stored()).toEqual([]);
    writeTranscript("alice", "two", later(), [line]);
    setAuthSession(null);
    expect(stored()).toEqual([]);
    setAuthSession({ userId: "alice", accessToken: "t" });
    writeTranscript("alice", "three", later(), [line]);
    setAuthSession({ userId: "bob", accessToken: "u" });
    expect(stored()).toEqual([]);
  });

  it("reports blocked or oversized storage instead of throwing", () => {
    expect(writeTranscript("alice", "big", later(), Array.from({ length: 400 }, (_, i) => ({ ...line, segmentId: `s${i}`, text: "x".repeat(4000) })))).toBe(false);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(writeTranscript("alice", "one", later(), [line])).toBe(false);
  });

  it("shows the cached text as plain text after a reload, before the server answers", () => {
    vi.stubGlobal("WebSocket", class { send() {} close() {} });
    setAuthSession({ userId: "alice", accessToken: "t" });
    writeTranscript("alice", "one", later(), [line]);
    const view = render(<LiveTranscript sessionId="one" accessToken="t" participants={[]} />);
    expect(screen.getByText("<img src=x>")).toBeInTheDocument();
    expect(view.container.querySelector("img")).toBeNull();
    act(() => view.unmount());
  });

  class Socket {
    static last: Socket;
    onopen?: () => void; onmessage?: (e: { data: string }) => void; onclose?: (e: { code: number }) => void;
    constructor() { Socket.last = this; }
    send() {} close() {}
    state(sequence: number, state: string) {
      act(() => this.onmessage!({ data: JSON.stringify({ session_id: "one", sequence, type: "session.state",
        payload: { session: { state, transcriptStatus: "capturing" } } }) }));
    }
  }
  const segment = { sessionId: "one", segmentId: "s2", participantId: "bob", attributionStatus: "verified", revision: 0,
    startMs: 0, endMs: 5, text: "from the server", isFinal: true };
  function live() {
    vi.stubGlobal("WebSocket", Socket);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ sequence: 1, segments: [segment], status: "capturing" }))));
    setAuthSession({ userId: "alice", accessToken: "t" });
    return render(<LiveTranscript sessionId="one" accessToken="t" participants={[]}
      endsAt="2030-01-01T00:10:00Z" serverTime="2030-01-01T00:00:00Z" />);
  }

  it("matches the server after a reconnect and deletes the copy when the debate ends", async () => {
    writeTranscript("alice", "one", later(), [line]);
    live();
    Socket.last.state(1, "active");
    expect(await screen.findByText("from the server")).toBeInTheDocument();
    expect(readTranscript("alice", "one")?.map(s => s.text)).toEqual(["from the server"]);
    Socket.last.state(2, "finishing");
    expect(stored()).toEqual([]);
    expect(screen.queryByText("from the server")).not.toBeInTheDocument();
  });

  it("keeps showing live text and warns when storage is blocked", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    live();
    Socket.last.state(1, "active");
    expect(await screen.findByText("from the server")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("can't keep a temporary copy");
  });
});
