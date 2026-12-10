import { describe, expect, it } from "vitest";
import { CAPTURE_PLAYOUT_MS, percentile, sampleFromReport, summarize } from "./audio-stats";

const report = (entries: Record<string, unknown>[]) => new Map(entries.map(e => [e.id as string, e])) as unknown as RTCStatsReport;
const stats = (jb: number, emitted: number, lost: number, received: number) => report([
  { id: "in", type: "inbound-rtp", kind: "audio", jitterBufferDelay: jb, jitterBufferEmittedCount: emitted, packetsLost: lost, packetsReceived: received, jitter: 0.004 },
  { id: "pair", type: "candidate-pair", state: "succeeded", nominated: true, currentRoundTripTime: 0.08, localCandidateId: "lc" },
  { id: "lc", type: "local-candidate", candidateType: "relay" },
]);

describe("audio latency estimate", () => {
  it("nearest-rank percentile", () => {
    expect(percentile([], 95)).toBeNull();
    expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
    expect(percentile(Array.from({ length: 100 }, (_, i) => i + 1), 95)).toBe(95);
  });
  it("derives jitter buffer, loss and one-way estimate from counter deltas", () => {
    const first = sampleFromReport(stats(1.0, 50, 0, 100), null, 0);
    expect(first.sample.oneWayMs).toBeNull(); // needs a delta
    const second = sampleFromReport(stats(4.0, 100, 1, 199), first.counters, 1000);
    expect(second.sample.rttMs).toBeCloseTo(80);
    expect(second.sample.jitterBufferMs).toBeCloseTo(60);
    expect(second.sample.lossPct).toBeCloseTo(1);
    expect(second.sample.oneWayMs).toBeCloseTo(40 + 60 + CAPTURE_PLAYOUT_MS);
    expect(second.sample.candidateType).toBe("relay");
    expect(summarize([first.sample, second.sample])).toMatchObject({ samples: 2, oneWayP95: 130, candidateTypes: ["relay"] });
  });
});
