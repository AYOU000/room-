import type { TranscriptSegment } from '../features/debate-room/types';

/** Wire shape of a transcript.revision payload (PROPOSED M4 contract, see backend room-contracts.ts). */
export type TranscriptRevision = {
  segment_id: string; revision: number; participant_id: string | null;
  start_ms: number; end_ms: number; text: string; is_final: boolean;
};

export function parseRevision(value: unknown): TranscriptRevision | null {
  const v = value as Partial<TranscriptRevision> | null;
  if (!v || typeof v.segment_id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(v.segment_id)) return null;
  if (!Number.isSafeInteger(v.revision) || v.revision! < 1) return null;
  if (!(v.participant_id === null || typeof v.participant_id === 'string')) return null;
  if (!Number.isSafeInteger(v.start_ms) || !Number.isSafeInteger(v.end_ms) || v.end_ms! < v.start_ms!) return null;
  if (typeof v.text !== 'string' || v.text.length > 2000 || typeof v.is_final !== 'boolean') return null;
  return v as TranscriptRevision;
}

/**
 * Replace-not-append: keeps one entry per segment, the highest revision wins and a final segment is frozen.
 * Duplicates, replays and late revisions therefore never duplicate or roll back text.
 */
export function applyRevision(segments: TranscriptSegment[], r: TranscriptRevision): TranscriptSegment[] {
  const index = segments.findIndex(s => s.segmentId === r.segment_id);
  const previous = index >= 0 ? segments[index]! : null;
  if (previous && (previous.revision >= r.revision || previous.isFinal)) return segments;
  const next: TranscriptSegment = {
    segmentId: r.segment_id, revision: r.revision, participantId: r.participant_id,
    startMs: r.start_ms, endMs: r.end_ms, text: r.text, isFinal: r.is_final,
  };
  const out = previous ? segments.map((s, i) => (i === index ? next : s)) : [...segments, next];
  return previous ? out : out.sort((a, b) => a.startMs - b.startMs || a.segmentId.localeCompare(b.segmentId));
}
