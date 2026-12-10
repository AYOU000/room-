import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { sessionRuntime } from '../src/session-runtime.js';
import type { PrismaRoomLifecycleService } from '../src/room-lifecycle.js';
import { loadSecurityConfig } from '../src/security-config.js';
import { sessionEventSchema, transcriptRevisionSchema } from '../src/room-contracts.js';

// Synthetic data only. M4-facing transcript relay and evaluation-status relay.
const id = '54697904-eca1-41f5-956c-8a50a41fdba2';
const first = '0b9a3a52-4a3c-4e43-9a8e-6a8f2d5f6a01';
const second = '1c8b4b63-5b4d-4f54-8b9f-7b9f3e6f7b02';
const outsider = '2d7c5c74-6c5e-4a65-9caf-8caf4f7f8c03';
const seg = (over: Record<string, unknown> = {}) => ({ segment_id: 'seg-1', revision: 1, participant_id: first, start_ms: 0, end_ms: 900, text: 'opening', is_final: false, ...over });

function fixture(state = 'ACTIVE', evaluationStatus = 'PENDING') {
  const row = { id, state, evaluationStatus, roomId: id, participants: [{ userId: first, slot: 1 }, { userId: second, slot: 2 }] };
  let sequence = 0;
  const update = vi.fn(async () => ({ eventSequence: ++sequence }));
  const db = {
    debateSession: {
      findUnique: async () => row,
      update,
      updateMany: vi.fn(async ({ data }: { data: { evaluationStatus: string } }) => { row.evaluationStatus = data.evaluationStatus; return { count: 1 }; }),
    },
    room: { findUniqueOrThrow: async () => ({ creatorId: first }) },
  } as unknown as PrismaClient;
  const snapshot = () => ({
    room: { id, status: 'closed', creatorId: first, title: 'Synthetic topic', description: null, durationSeconds: 600 },
    session: { id, state: 'ended', evaluationStatus: row.evaluationStatus.toLowerCase(), startedAt: null, endsAt: null, endedAt: null, endReason: 'timer', serverTime: new Date() },
    participants: [],
  });
  const service = { readRoom: vi.fn(async () => snapshot()) } as unknown as PrismaRoomLifecycleService;
  const config = loadSecurityConfig({ LIVEKIT_API_KEY: 'synthetic', LIVEKIT_API_SECRET: 'synthetic-test-only-secret-value-0123456789' });
  return { runtime: sessionRuntime(db, service, config), update, row };
}

describe('transcript.revision relay', () => {
  it('relays newer revisions once and drops duplicates, stale and post-final revisions', async () => {
    const { runtime, update } = fixture();
    expect(await runtime.publishTranscript(id, seg())).toBe(true);
    expect(await runtime.publishTranscript(id, seg())).toBe(false);                       // duplicate
    expect(await runtime.publishTranscript(id, seg({ revision: 3, text: 'opening line', is_final: true }))).toBe(true);
    expect(await runtime.publishTranscript(id, seg({ revision: 2 }))).toBe(false);        // late
    expect(await runtime.publishTranscript(id, seg({ revision: 4, text: 'rewrite' }))).toBe(false); // after final
    expect(update).toHaveBeenCalledTimes(2); // only two sequenced events were emitted
  });
  it('rejects unknown speakers, inactive sessions and malformed segments; allows unattributed', async () => {
    const { runtime } = fixture();
    await expect(runtime.publishTranscript(id, seg({ participant_id: outsider }))).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(await runtime.publishTranscript(id, seg({ segment_id: 'seg-2', participant_id: null }))).toBe(true);
    await expect(runtime.publishTranscript(id, seg({ end_ms: -1 }))).rejects.toBeTruthy();
    await expect(runtime.publishTranscript(id, seg({ segment_id: '../x' }))).rejects.toBeTruthy();
    await expect(runtime.publishTranscript(id, { ...seg(), extra: 1 })).rejects.toBeTruthy();
    await expect(fixture('FINISHING').runtime.publishTranscript(id, seg())).rejects.toMatchObject({ code: 'STATE_CONFLICT' });
  });
  it('wire envelope accepts transcript events and rejects mismatched payload types', () => {
    const base = { event_id: id, session_id: id, sequence: 1, server_time: new Date().toISOString() };
    expect(sessionEventSchema.safeParse({ ...base, type: 'transcript.revision', payload: transcriptRevisionSchema.parse(seg()) }).success).toBe(true);
    expect(sessionEventSchema.safeParse({ ...base, type: 'session.state', payload: seg() }).success).toBe(false);
    expect(sessionEventSchema.safeParse({ ...base, type: 'transcript.deleted', payload: seg() }).success).toBe(false);
  });
});

describe('evaluation status relay', () => {
  it('follows pending -> processing -> completed, idempotently, and broadcasts each change', async () => {
    const { runtime, row, update } = fixture('ENDED');
    await runtime.setEvaluationStatus(id, 'PROCESSING');
    await runtime.setEvaluationStatus(id, 'PROCESSING');
    await runtime.setEvaluationStatus(id, 'COMPLETED');
    expect(row.evaluationStatus).toBe('COMPLETED');
    expect(update).toHaveBeenCalledTimes(2);
  });
  it('rejects illegal transitions', async () => {
    await expect(fixture('ENDED', 'COMPLETED').runtime.setEvaluationStatus(id, 'PROCESSING')).rejects.toMatchObject({ code: 'STATE_CONFLICT' });
    await expect(fixture('ENDED', 'UNAVAILABLE').runtime.setEvaluationStatus(id, 'COMPLETED')).rejects.toMatchObject({ code: 'STATE_CONFLICT' });
  });
});
