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
});
