import { describe, expect, it, vi } from 'vitest';
import { TokenVerifier, RoomServiceClient, TrackType, TrackSource } from 'livekit-server-sdk';
import type { PrismaClient } from '@prisma/client';
import { sessionRuntime } from '../src/session-runtime.js';
import type { PrismaRoomLifecycleService } from '../src/room-lifecycle.js';
import { loadSecurityConfig } from '../src/security-config.js';

describe('M4 session handoff', () => {
  const id = '54697904-eca1-41f5-956c-8a50a41fdba2';
  const participants = [{ userId: 'first', slot: 1 }, { userId: 'second', slot: 2 }];
  function fixture(state: string) {
    const row = { id, state, roomId: id, endsAt: new Date(Date.now() + 120000), participants };
    const tx = {
      $queryRaw: vi.fn(), debateSession: {findUnique: async () => row, findUniqueOrThrow: async () => row, update: vi.fn()},
      sessionParticipant: {findMany: async () => participants},
    };
    const db = { ...tx, $transaction: (run: (client: typeof tx) => unknown) => run(tx) } as unknown as PrismaClient;
    const config = loadSecurityConfig({ LIVEKIT_API_KEY: 'synthetic', LIVEKIT_API_SECRET: 'synthetic-test-only-secret-value-0123456789' });
    return { runtime: sessionRuntime(db, {} as PrismaRoomLifecycleService, config), config };
  }
  it('signs an active-room subscribe-only grant with participant ownership', async () => {
    const { runtime, config } = fixture('ACTIVE');
    const handoff = await runtime.asrAccess(id);
    const claims = await new TokenVerifier(config.livekitApiKey!, config.livekitApiSecret!).verify(handoff.token);
    expect(claims.sub).toBe('asr_' + id);
    expect(claims.video).toMatchObject({room: 'room_' + id, roomJoin: true, canPublish: false, canPublishData: false, canSubscribe: true, roomAdmin: false, roomRecord: false, hidden: true});
    expect(handoff.owners.map(p => p.participantId)).toEqual(['first', 'second']);
    await expect(fixture('ENDED').runtime.asrAccess(id)).rejects.toMatchObject({ code: 'STATE_CONFLICT' });
  });
  it('attributes only known human microphone publications to stable account IDs', async () => {
    const mic = {type: TrackType.AUDIO, source: TrackSource.MICROPHONE, sid: 'mic-1'};
    const list = vi.spyOn(RoomServiceClient.prototype, 'listParticipants').mockResolvedValue([
      { identity: 'second', tracks: [mic, {...mic, source: TrackSource.SCREEN_SHARE_AUDIO}] },
      { identity: 'unknown', tracks: [mic] },
    ] as Awaited<ReturnType<RoomServiceClient['listParticipants']>>);
    try {
      expect(await fixture('ACTIVE').runtime.asrTracks(id)).toEqual([
        { sessionId: id, trackSid: 'mic-1', ownerIdentity: 'second', participantId: 'second', slot: 2 },
      ]);
    } finally { list.mockRestore(); }
  });
});
