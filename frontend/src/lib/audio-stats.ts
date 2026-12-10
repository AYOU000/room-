import type { Room, RemoteAudioTrack } from 'livekit-client';

/**
 * One-way audio latency ESTIMATE from WebRTC stats (receiver side), sampled every second:
 *   oneWay ≈ RTT/2 + jitter-buffer delay + CAPTURE_PLAYOUT_MS
 * RTT is the selected ICE candidate pair's currentRoundTripTime (subscriber leg to the SFU, doubled
 * path not measured end-to-end). This is a documented estimate, not a mouth-to-ear measurement.
 */
export const CAPTURE_PLAYOUT_MS = 30;

export type AudioSample = {
  t: number; rttMs: number | null; jitterBufferMs: number | null; jitterMs: number | null;
  lossPct: number | null; oneWayMs: number | null; candidateType: string | null;
};
type Counters = { jbDelay: number; jbEmitted: number; lost: number; received: number };

export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]!;
}

export function summarize(samples: AudioSample[]) {
  const pick = (k: keyof AudioSample) => samples.map(s => s[k]).filter((v): v is number => typeof v === 'number');
  const oneWay = pick('oneWayMs'); const rtt = pick('rttMs'); const loss = pick('lossPct');
  return {
    samples: samples.length,
    oneWayP50: percentile(oneWay, 50), oneWayP95: percentile(oneWay, 95),
    rttP50: percentile(rtt, 50), rttP95: percentile(rtt, 95),
    lossMaxPct: loss.length ? Math.max(...loss) : null,
    candidateTypes: [...new Set(samples.map(s => s.candidateType).filter(Boolean))],
    method: `oneWay = rtt/2 + jitterBuffer + ${CAPTURE_PLAYOUT_MS}ms (estimate)`,
  };
}

/** Pure: derive one sample from a stats report and the previous cumulative counters. */
export function sampleFromReport(report: RTCStatsReport, previous: Counters | null, t: number): { sample: AudioSample; counters: Counters | null } {
  let inbound: Record<string, number> | null = null;
  let pair: Record<string, unknown> | null = null;
  const byId = new Map<string, Record<string, unknown>>();
  report.forEach((stat: Record<string, unknown>) => {
    byId.set(stat.id as string, stat);
    if (stat.type === 'inbound-rtp' && stat.kind === 'audio') inbound = stat as Record<string, number>;
    if (stat.type === 'candidate-pair' && (stat.nominated || stat.selected) && stat.state === 'succeeded') pair = stat;
  });
  const rttMs = pair && typeof (pair as Record<string, unknown>).currentRoundTripTime === 'number' ? ((pair as Record<string, number>).currentRoundTripTime * 1000) : null;
  const local = pair ? byId.get((pair as Record<string, string>).localCandidateId) : undefined;
  const candidateType = (local?.candidateType as string | undefined) ?? null;
  if (!inbound) return { sample: { t, rttMs, jitterBufferMs: null, jitterMs: null, lossPct: null, oneWayMs: null, candidateType }, counters: previous };
  const s = inbound as Record<string, number>;
  const counters: Counters = { jbDelay: s.jitterBufferDelay ?? 0, jbEmitted: s.jitterBufferEmittedCount ?? 0, lost: s.packetsLost ?? 0, received: s.packetsReceived ?? 0 };
  let jitterBufferMs: number | null = null, lossPct: number | null = null;
  if (previous) {
    const emitted = counters.jbEmitted - previous.jbEmitted;
    if (emitted > 0) jitterBufferMs = ((counters.jbDelay - previous.jbDelay) / emitted) * 1000;
    const lost = counters.lost - previous.lost, got = counters.received - previous.received;
    if (lost + got > 0) lossPct = (Math.max(0, lost) / (Math.max(0, lost) + got)) * 100;
  }
  const oneWayMs = rttMs !== null && jitterBufferMs !== null ? rttMs / 2 + jitterBufferMs + CAPTURE_PLAYOUT_MS : null;
  return { sample: { t, rttMs, jitterBufferMs, jitterMs: typeof s.jitter === 'number' ? s.jitter * 1000 : null, lossPct, oneWayMs, candidateType }, counters };
}

/** Samples the first subscribed remote microphone once per interval. Returns a stop function. */
export function startAudioStats(room: Room, onSample: (s: AudioSample) => void, intervalMs = 1000) {
  let previous: Counters | null = null;
  const timer = setInterval(async () => {
    const track = [...room.remoteParticipants.values()].flatMap(p => [...p.audioTrackPublications.values()]).find(pub => pub.track)?.track as RemoteAudioTrack | undefined;
    const report = await track?.getRTCStatsReport().catch(() => undefined);
    if (!report) return;
    const { sample, counters } = sampleFromReport(report, previous, Date.now());
    previous = counters;
    onSample(sample);
  }, intervalMs);
  return () => clearInterval(timer);
}
