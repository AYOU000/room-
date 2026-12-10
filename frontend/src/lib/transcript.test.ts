import { describe, expect, it } from "vitest";
import { applyRevision, parseRevision, type TranscriptRevision } from "./transcript";

const r = (over: Partial<TranscriptRevision> = {}): TranscriptRevision =>
  ({ segment_id: "a", revision: 1, participant_id: "p1", start_ms: 0, end_ms: 100, text: "first", is_final: false, ...over });

describe("transcript revisions", () => {
  it("replaces text per segment and never duplicates on replay", () => {
    let s = applyRevision([], r());
    s = applyRevision(s, r());                                  // duplicate
    s = applyRevision(s, r({ revision: 2, text: "first words" }));
    s = applyRevision(s, r({ revision: 1, text: "stale" }));    // late
    s = applyRevision(s, r({ revision: 2, text: "first words" })); // replay after reconnect
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ revision: 2, text: "first words" });
  });
  it("freezes final segments and orders by start time when out of order", () => {
    let s = applyRevision([], r({ segment_id: "b", start_ms: 500, end_ms: 600, text: "second" }));
    s = applyRevision(s, r({ is_final: true, revision: 3, text: "first final" }));
    s = applyRevision(s, r({ revision: 4, text: "rewrite" }));
    expect(s.map(x => x.text)).toEqual(["first final", "second"]);
  });
  it("rejects malformed payloads", () => {
    expect(parseRevision(r())).not.toBeNull();
    expect(parseRevision({ ...r(), revision: 0 })).toBeNull();
    expect(parseRevision({ ...r(), end_ms: -1 })).toBeNull();
    expect(parseRevision({ ...r(), segment_id: "a b" })).toBeNull();
    expect(parseRevision({ ...r(), text: "x".repeat(2001) })).toBeNull();
    expect(parseRevision(null)).toBeNull();
  });
});
