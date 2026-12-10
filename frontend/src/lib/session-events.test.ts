import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { subscribeSession } from "./session-events";

const ID = "54697904-eca1-41f5-956c-8a50a41fdba2";
const snap = (n: number, sid = ID) => ({ session: { id: sid }, marker: n }) as never;
const frame = (sequence: number, sid = ID, type = "session.state") =>
  JSON.stringify({ session_id: sid, type, sequence, payload: snap(sequence, sid) });

class FakeSocket {
  static all: FakeSocket[] = [];
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  constructor(public url: URL) { FakeSocket.all.push(this); }
  send(d: string) { this.sent.push(d); }
  close() {}
}

describe("subscribeSession replay/reorder/outage", () => {
  beforeEach(() => { vi.useFakeTimers(); FakeSocket.all = []; vi.stubGlobal("WebSocket", FakeSocket); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("applies each sequence once: duplicates and late (reordered) events are dropped", () => {
    const apply = vi.fn();
    subscribeSession(ID, "t", apply);
    const s = FakeSocket.all[0];
    for (const n of [1, 2, 2, 4, 3, 1, 5]) s.onmessage!({ data: frame(n) });
    expect(apply.mock.calls.map(c => c[0].marker)).toEqual([1, 2, 4, 5]); // gap 2->4 applied: full snapshot reconciles
  });

  it("ignores other sessions, other types, malformed and non-integer sequences", () => {
    const apply = vi.fn();
    subscribeSession(ID, "t", apply);
    const s = FakeSocket.all[0];
    s.onmessage!({ data: frame(1, "11111111-1111-4111-8111-111111111111") });
    s.onmessage!({ data: frame(2, ID, "unknown.type") });
    s.onmessage!({ data: "{not json" });
    s.onmessage!({ data: frame(1.5) });
    s.onmessage!({ data: frame(3) });
    expect(apply.mock.calls.map(c => c[0].marker)).toEqual([3]);
  });

  it("reconnects after a network drop but not after auth/membership close (1008)", () => {
    const apply = vi.fn();
    subscribeSession(ID, "t", apply);
    FakeSocket.all[0].onclose!({ code: 1006 });
    vi.advanceTimersByTime(1500);
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.all[1].onopen!();
    expect(JSON.parse(FakeSocket.all[1].sent[0])).toEqual({ session_id: ID, authorization: "Bearer t" });
    FakeSocket.all[1].onclose!({ code: 1008 });
    vi.advanceTimersByTime(10_000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("keeps the sequence floor across reconnects so replayed history is not re-applied", () => {
    const apply = vi.fn();
    subscribeSession(ID, "t", apply);
    FakeSocket.all[0].onmessage!({ data: frame(7) });
    FakeSocket.all[0].onclose!({ code: 1006 });
    vi.advanceTimersByTime(1500);
    FakeSocket.all[1].onmessage!({ data: frame(7) });
    FakeSocket.all[1].onmessage!({ data: frame(8) });
    expect(apply.mock.calls.map(c => c[0].marker)).toEqual([7, 8]);
  });

  it("delivers valid transcript revisions and shares the sequence floor with state", () => {
    const apply = vi.fn(); const onTranscript = vi.fn();
    subscribeSession(ID, "t", apply, onTranscript);
    const s = FakeSocket.all[0];
    const rev = (sequence: number, payload: unknown) => JSON.stringify({ session_id: ID, type: "transcript.revision", sequence, payload });
    const seg = { segment_id: "seg-1", revision: 1, participant_id: null, start_ms: 0, end_ms: 10, text: "hi", is_final: false };
    s.onmessage!({ data: rev(1, seg) });
    s.onmessage!({ data: rev(1, seg) });                       // duplicate sequence
    s.onmessage!({ data: rev(2, { ...seg, segment_id: "../x" }) }); // invalid payload
    s.onmessage!({ data: frame(3) });
    s.onmessage!({ data: rev(2, seg) });                       // late
    expect(onTranscript).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("stops everything after unsubscribe", () => {
    const apply = vi.fn();
    const stop = subscribeSession(ID, "t", apply);
    const s = FakeSocket.all[0];
    stop();
    s.onmessage?.({ data: frame(1) });
    expect(apply).not.toHaveBeenCalled();
  });
});
