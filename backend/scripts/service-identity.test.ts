import { describe, expect, it, vi } from 'vitest';
import { RoomServiceClient, TrackType, TrackSource } from 'livekit-server-sdk';
import type { PrismaClient } from '@prisma/client';
import { sessionRuntime } from '../src/session-runtime.js';
import type { PrismaRoomLifecycleService } from '../src/room-lifecycle.js';
import { loadSecurityConfig } from '../src/security-config.js';

// Synthetic data only. Verifies the ASR service identity never becomes a human slot.
describe('service identity isolation', () => {
  const id = '54697904-eca1-41f5-956c-8a50a41fdba2';
  const participants = [{ userId: 'first', slot: 1 }, { userId: 'second', slot: 2 }];
  function fixture() {
    const row = { id, state: 'ACTIVE', roomId: id, endsAt: new Date(Date.now() + 600_000), participants };
    const create = vi.fn();
    const tx = {
      $queryRaw: vi.fn(),
      debateSession: { findUnique: async () => row, findUniqueOrThrow: async () => row, update: vi.fn() },
      sessionParticipant: { findMany: async () => participants, create, createMany: create, upsert: create },
    };
    const db = { ...tx, $transaction: (run: (c: typeof tx) => unknown) => run(tx) } as unknown as PrismaClient;
    const config = loadSecurityConfig({ LIVEKIT_API_KEY: 'synthetic', LIVEKIT_API_SECRET: 'synthetic-test-only-secret-value-0123456789' });
    return { runtime: sessionRuntime(db, {} as PrismaRoomLifecycleService, config), create };
  }

  it('asrAccess writes no participant row and still reports exactly two owners', async () => {
    const { runtime, create } = fixture();
    const a = await runtime.asrAccess(id);
    expect(create).not.toHaveBeenCalled();
    expect(a.owners).toHaveLength(2);
    expect(a.owners.map(o => o.ownerIdentity)).not.toContain(`asr_${id}`);
  });

  it('asr bot, duplicate identities and non-microphone tracks are never attributed', async () => {
    const mic = { type: TrackType.AUDIO, source: TrackSource.MICROPHONE };
    const list = vi.spyOn(RoomServiceClient.prototype, 'listParticipants').mockResolvedValue([
      { identity: `asr_${id}`, tracks: [{ ...mic, sid: 'bot' }] },
      { identity: 'first', tracks: [{ ...mic, sid: 'a' }, { type: TrackType.VIDEO, source: TrackSource.CAMERA, sid: 'cam' }] },
      { identity: 'second', tracks: [{ ...mic, sid: 'b' }, { ...mic, source: TrackSource.SCREEN_SHARE_AUDIO, sid: 'scr' }] },
    ] as Awaited<ReturnType<RoomServiceClient['listParticipants']>>);
    try {
      const tracks = await fixture().runtime.asrTracks(id);
      expect(tracks.map(t => t.trackSid)).toEqual(['a', 'b']);
      expect(new Set(tracks.map(t => t.slot))).toEqual(new Set([1, 2]));
    } finally { list.mockRestore(); }
  });

  it('a track-SID change after reconnect is re-resolved to the same account and slot', async () => {
    const mic = { type: TrackType.AUDIO, source: TrackSource.MICROPHONE };
    const list = vi.spyOn(RoomServiceClient.prototype, 'listParticipants');
    try {
      const { runtime } = fixture();
      list.mockResolvedValueOnce([{ identity: 'second', tracks: [{ ...mic, sid: 'old' }] }] as never);
      list.mockResolvedValueOnce([{ identity: 'second', tracks: [{ ...mic, sid: 'new' }] }] as never);
      const [before] = await runtime.asrTracks(id);
      const [after] = await runtime.asrTracks(id);
      expect([before.participantId, before.slot]).toEqual([after.participantId, after.slot]);
      expect([before.trackSid, after.trackSid]).toEqual(['old', 'new']);
    } finally { list.mockRestore(); }
  });
});
