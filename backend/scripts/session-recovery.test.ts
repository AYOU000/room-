import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { AccessToken, RoomServiceClient, TrackSource, TrackType } from 'livekit-server-sdk';
import type { PrismaClient } from '@prisma/client';
import { sessionRuntime } from '../src/session-runtime.js';
import type { PrismaRoomLifecycleService } from '../src/room-lifecycle.js';
import { loadSecurityConfig } from '../src/security-config.js';
import { createApp } from '../src/app.js';
import { EvaluationWorker } from '../src/evaluation-worker.js';
import { PrismaEvaluationStore } from '../src/evaluation-store.js';

// Synthetic, in-memory world: a stateful fake database + service + LiveKit. Exercises the reconnect
// controller, media shutdown and the hand-off to M4's evaluation worker (whose own claim/once-only behaviour is covered by evaluation tests). It is NOT evidence of real LiveKit/Postgres behaviour.
const SID = '54697904-eca1-41f5-956c-8a50a41fdba2';
const FIRST = '0b9a3a52-4a3c-4e43-9a8e-6a8f2d5f6a01';
const SECOND = '1c8b4b63-5b4d-4f54-8b9f-7b9f3e6f7b02';
const KEY = 'synthetic', SECRET = 'synthetic-test-only-secret-value-0123456789';
const T0 = new Date('2026-12-10T10:00:00.000Z');

type Row = Record<string, any>;
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if ('in' in v) return v.in.includes(row[k]);
      return true; // range filters are not needed by these tests
    }
    if (v instanceof Date) return row[k]?.getTime?.() === v.getTime();
    return v === undefined ? true : row[k] === v;
  });
}
function apply(row: Row, data: Row) {
  for (const [k, v] of Object.entries(data)) row[k] = v && typeof v === 'object' && 'increment' in v ? (row[k] ?? 0) + v.increment : v;
}

function world(opts: { state?: string; endedAt?: Date | null } = {}) {
  const participants: Row[] = [FIRST, SECOND].map((userId, i) => ({
    id: `p${i + 1}`, sessionId: SID, userId, slot: i + 1, audioConnected: true, microphoneReady: true,
    audioObservedAt: T0, disconnectDeadline: null, isReady: true,
  }));
  const session: Row = {
    id: SID, roomId: SID, state: opts.state ?? 'ACTIVE', endReason: null, startedAt: T0, endsAt: new Date(T0.getTime() + 600_000),
    endedAt: opts.endedAt ?? null, evaluationStatus: 'PENDING', captureComplete: false, finalizationTriggeredAt: null,
    topicSnapshot: 'Synthetic topic', finalizationAttempts: 0, mediaClosed: false, mediaGrantExpiresAt: null, eventSequence: 0, participants,
    room: { creatorId: FIRST, inviteExpiresAt: new Date(T0.getTime() + 86_400_000) },
  };
  participants.forEach(p => { p.session = session; });
  const seen = new Set<string>();
  const db = {
    mediaWebhookEvent: {
      create: async ({ data }: Row) => { if (seen.has(data.id)) throw Object.assign(new Error('unique'), { code: 'P2002' }); seen.add(data.id); },
      deleteMany: async ({ where }: Row) => { if (where?.id) seen.delete(where.id); return { count: 1 }; },
    },
    debateSession: {
      findMany: async () => (['WAITING', 'ACTIVE', 'FINISHING'].includes(session.state) || !session.mediaClosed ? [session] : []),
      findUniqueOrThrow: async () => session,
      findUnique: async () => session,
      update: async ({ data }: Row) => { apply(session, data); return session; },
      updateMany: async ({ where, data }: Row) => { if (!matches(session, where)) return { count: 0 }; apply(session, data); return { count: 1 }; },
    },
    sessionParticipant: {
      findMany: async () => participants,
      findUnique: async ({ where }: Row) => participants.find(p => p.userId === where.sessionId_userId.userId) ?? null,
      findUniqueOrThrow: async ({ where }: Row) => participants.find(p => p.id === where.id)!,
      updateMany: async ({ where, data }: Row) => {
        const hit = participants.filter(p => matches(p, where)); hit.forEach(p => apply(p, data)); return { count: hit.length };
      },
    },
  } as unknown as PrismaClient;
  const service = {
    cancelRoom: vi.fn(),
    readRoom: async () => ({
      room: { id: SID, status: 'active', creatorId: FIRST, title: 'Synthetic topic', description: null, durationSeconds: 600 },
      session: { id: SID, state: session.state.toLowerCase(), evaluationStatus: session.evaluationStatus.toLowerCase(), startedAt: session.startedAt, endsAt: session.endsAt, endedAt: session.endedAt, endReason: session.endReason?.toLowerCase() ?? null, serverTime: new Date() },
      participants: participants.map(p => ({ participantId: p.userId, slot: p.slot, ready: true, consentVersion: 'privacy-v1', connection: p.audioConnected ? 'connected' : 'disconnected' })),
    }),
    endSession: async (_id: string, reason: string, now: Date) => {
      if (session.state !== 'ACTIVE' || (reason === 'TIMER' && session.endsAt > now)) return;
      Object.assign(session, { state: 'FINISHING', endReason: reason, endedAt: now });
    },
    completeFinalization: async () => { if (session.state === 'FINISHING') session.state = 'ENDED'; },
    markAudioConnection: async (_id: string, userId: string, connected: boolean) => {
      const p = participants.find(x => x.userId === userId)!;
      Object.assign(p, { audioConnected: connected, audioObservedAt: new Date(), ...(connected ? { disconnectDeadline: null } : { microphoneReady: false }) });
    },
  } as unknown as PrismaRoomLifecycleService;
  const config = loadSecurityConfig({ LIVEKIT_API_KEY: KEY, LIVEKIT_API_SECRET: SECRET });
  const runtime = sessionRuntime(db, service, config);
  // Fake LiveKit
  let live: string[] = [FIRST, SECOND];
  const calls = { removed: [] as string[], revoked: [] as string[], deleted: 0 };
  vi.spyOn(PrismaEvaluationStore.prototype, 'reconcile').mockResolvedValue(undefined as never);
  const submit = vi.spyOn(EvaluationWorker.prototype, 'submit').mockResolvedValue(undefined as never);
  const spies = [
    vi.spyOn(RoomServiceClient.prototype, 'listParticipants').mockImplementation(async () => live.map(identity => ({ identity, tracks: [] })) as never),
    vi.spyOn(RoomServiceClient.prototype, 'updateParticipant').mockImplementation(async (_r: string, identity: string, _m?: unknown, perm?: { canPublish?: boolean }) => { if (perm?.canPublish === false) calls.revoked.push(identity); return {} as never; }),
    vi.spyOn(RoomServiceClient.prototype, 'removeParticipant').mockImplementation(async (_r: string, identity: string) => { calls.removed.push(identity); live = live.filter(x => x !== identity); return {} as never; }),
    vi.spyOn(RoomServiceClient.prototype, 'deleteRoom').mockImplementation(async () => { calls.deleted++; live = []; }),
  ];
  return { runtime, session, participants, calls, config, submit, setLive: (v: string[]) => { live = v; }, getLive: () => live, spies, seen };
}

const at = (ms: number) => vi.setSystemTime(new Date(T0.getTime() + ms));
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); at(0); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('reconnect controller and 60 s grace', () => {
  it('revokes stale waiting-room rights on reconnect even when webhooks are disabled', async () => {
    const w = world({state:'WAITING'});
    w.spies[0]!.mockResolvedValue([
      {identity:FIRST, permission:{canPublish:true,canSubscribe:false}},
      {identity:SECOND, permission:{canPublish:false,canSubscribe:false}},
    ] as never);
    await w.runtime.tick();
    expect(w.spies[1]).toHaveBeenCalledTimes(1);
    expect(w.spies[1]).toHaveBeenCalledWith('room_'+SID,FIRST,{
      permission:{canPublish:false,canSubscribe:false,canPublishData:false}
    });
    expect(w.calls.removed).toEqual([]);
  });

  it('keeps the timer running and restores state when the player returns inside the grace', async () => {
    const w = world();
    const endsAt = w.session.endsAt.getTime();
    w.setLive([SECOND]);
    await w.runtime.tick();
    expect(w.participants[0].audioConnected).toBe(false);
    expect(w.participants[0].disconnectDeadline.getTime()).toBe(T0.getTime() + 60_000);
    expect(w.session.state).toBe('ACTIVE');
    at(30_000); w.setLive([FIRST, SECOND]);
    await w.runtime.tick();
    expect(w.participants[0]).toMatchObject({ audioConnected: true, disconnectDeadline: null });
    expect(w.session.state).toBe('ACTIVE');
    expect(w.session.endsAt.getTime()).toBe(endsAt); // never paused or extended
    expect(w.session.finalizationAttempts).toBe(0);
  });

  it('ends as interrupted (disconnect) when the grace expires, and a late return cannot resurrect it', async () => {
    const w = world();
    w.session.mediaGrantExpiresAt = new Date(T0.getTime() + 300_000); // grant issued before the disconnect
    w.setLive([SECOND]);
    await w.runtime.tick();
    at(60_500);
    await w.runtime.tick();
    expect(w.session).toMatchObject({ state: 'ENDED', endReason: 'DISCONNECT' });
    at(61_000); w.setLive([FIRST, SECOND]); // player shows up after expiry
    await w.runtime.tick();
    expect(w.session.state).not.toBe('ACTIVE');
    expect(w.getLive()).toEqual([]); // and is removed again, never left publishing
  });

  it('does not start a grace for a player who stays connected', async () => {
    const w = world();
    await w.runtime.tick();
    expect(w.participants.every(p => p.disconnectDeadline === null)).toBe(true);
  });
});

describe('finish, media shutdown and M4 hand-off', () => {
  const finish = (w: ReturnType<typeof world>, now = 0) => Object.assign(w.session, { state: 'FINISHING', endReason: 'USER_END', endedAt: new Date(T0.getTime() + now) });

  it('closeHumans revokes and removes both humans immediately but leaves the ASR identity for its drain', async () => {
    const w = world();
    w.setLive([FIRST, SECOND, `asr_${SID}`]);
    await w.runtime.closeHumans(SID);
    expect(w.calls.revoked.sort()).toEqual([FIRST, SECOND].sort());
    expect(w.calls.removed.sort()).toEqual([FIRST, SECOND].sort());
    expect(w.getLive()).toEqual([`asr_${SID}`]);
    await w.runtime.closeHumans(SID); // idempotent
    expect(w.calls.removed).toHaveLength(2);
  });

  it('a finishing session loses all media, is handed to M4 and ends; a pre-end grant cannot bring a human back', async () => {
    const w = world();
    w.setLive([FIRST, SECOND, `asr_${SID}`]);
    finish(w);
    w.session.mediaGrantExpiresAt = new Date(T0.getTime() + 300_000); // an already-issued grant is still valid
    await w.runtime.tick();
    expect(w.session.state).toBe('ENDED');
    expect(w.calls.deleted).toBeGreaterThan(0);
    expect(w.getLive()).toEqual([]);
    expect(w.submit).toHaveBeenCalledTimes(1);
    expect(w.submit.mock.calls[0]![0]).toMatchObject({ sessionId: SID, members: [FIRST, SECOND] });
    w.setLive([FIRST]); at(2_000); // token issued before the end re-creates the room
    await w.runtime.tick();
    expect(w.getLive()).toEqual([]);
    expect(w.session.mediaClosed).toBe(false); // keeps sweeping until the grant expires
    at(301_000);
    await w.runtime.tick();
    expect(w.session.mediaClosed).toBe(true);
  });

  it('a LiveKit outage while finishing still hands over to evaluation and retries the media shutdown', async () => {
    const w = world();
    finish(w);
    w.spies[0]!.mockRejectedValue(new Error('livekit unreachable'));
    const remove = w.spies[3]!.mockRejectedValue(new Error('livekit unreachable'));
    await w.runtime.tick();
    expect(w.submit).toHaveBeenCalledTimes(1);
    expect(w.session).toMatchObject({ state: 'ENDED', endReason: 'USER_END', mediaClosed: false });
    w.spies[0]!.mockImplementation(async () => [] as never);
    remove.mockImplementation((async () => {}) as never);
    await w.runtime.tick();
    expect(w.session.mediaClosed).toBe(true);
  });

  it('does not re-submit evaluation once it is no longer pending', async () => {
    const w = world();
    finish(w);
    w.session.evaluationStatus = 'COMPLETED';
    await w.runtime.tick();
    expect(w.submit).not.toHaveBeenCalled();
    expect(w.session.state).toBe('ENDED');
  });

  it('a repeated finish leaves one terminal session; later ticks never reopen it', async () => {
    const w = world();
    finish(w);
    finish(w, 0);
    for (let i = 0; i < 4; i++) await w.runtime.tick();
    expect(w.session.state).toBe('ENDED');
    expect(w.session.endReason).toBe('USER_END');
  });

  it('an expired timer ends the debate and closes media in the same pass', async () => {
    const w = world();
    at(601_000);
    await w.runtime.tick();
    expect(w.session).toMatchObject({ state: 'ENDED', endReason: 'TIMER' });
    expect(w.getLive()).toEqual([]);
  });
});

describe('failure paths (M2-W5)', () => {
  const failing = (w: ReturnType<typeof world>) => w.spies[0]!.mockRejectedValue(new Error('livekit unreachable'));

  it('survives a short LiveKit blip and resets the failure count on success', async () => {
    const w = world();
    const list = w.spies[0]!;
    for (let round = 0; round < 2; round++) {
      failing(w);
      for (let i = 0; i < 4; i++) await w.runtime.tick();
      list.mockImplementation(async () => [FIRST, SECOND].map(identity => ({ identity, tracks: [] })) as never);
      await w.runtime.tick();
    }
    expect(w.session.state).toBe('ACTIVE');
  });

  it('interrupts the debate when LiveKit stays unreachable', async () => {
    const w = world();
    failing(w);
    for (let i = 0; i < 4; i++) await w.runtime.tick();
    expect(w.session.state).toBe('ACTIVE');
    await w.runtime.tick();
    expect(w.session.endReason).toBe('SERVICE_FAILURE');
    expect(w.session.state).not.toBe('ACTIVE');
  });

  it('a join webhook arriving after the grace expired ends the debate instead of clearing the deadline', async () => {
    const w = world();
    w.participants[0].audioConnected = false;
    w.participants[0].disconnectDeadline = new Date(T0.getTime() + 60_000);
    at(61_000);
    const body = JSON.stringify({ id: 'late', event: 'participant_joined', createdAt: Math.floor(Date.now() / 1000) + 1,
      room: { name: `room_${SID}` }, participant: { identity: FIRST } });
    const token = new AccessToken(KEY, SECRET);
    token.sha256 = createHash('sha256').update(body).digest('base64');
    await w.runtime.handleWebhook(body, await token.toJwt());
    expect(w.session).toMatchObject({ state: 'FINISHING', endReason: 'DISCONNECT' });
  });
});

describe('LiveKit webhooks', () => {
  async function signed(w: ReturnType<typeof world>, event: Record<string, unknown>) {
    const body = JSON.stringify(event);
    const token = new AccessToken(KEY, SECRET);
    token.sha256 = createHash('sha256').update(body).digest('base64');
    return { body, authorization: await token.toJwt() };
  }
  const ev = (id: string, type: string, extra: Record<string, unknown> = {}) =>
    ({ id, event: type, createdAt: Math.floor(Date.now() / 1000) + 1, room: { name: `room_${SID}` }, ...extra });

  it('rejects missing, forged and body-mismatched signatures', async () => {
    const w = world();
    const { body, authorization } = await signed(w, ev('e0', 'participant_left', { participant: { identity: FIRST } }));
    await expect(w.runtime.handleWebhook(body, undefined)).rejects.toMatchObject({ status: 401 });
    await expect(w.runtime.handleWebhook(body, authorization + 'x')).rejects.toMatchObject({ status: 401 });
    await expect(w.runtime.handleWebhook(body.replace('e0', 'e9'), authorization)).rejects.toMatchObject({ status: 401 });
    expect(w.seen.size).toBe(0); // nothing recorded for unauthenticated calls
  });

  it('processes a left event once; replays are acknowledged as duplicates with no second effect', async () => {
    const w = world();
    at(5_000);
    const { body, authorization } = await signed(w, ev('e1', 'participant_left', { participant: { identity: FIRST } }));
    expect(await w.runtime.handleWebhook(body, authorization)).toBe('processed');
    const deadline = w.participants[0].disconnectDeadline;
    expect(deadline.getTime()).toBe(T0.getTime() + 5_000 + 60_000);
    at(20_000);
    expect(await w.runtime.handleWebhook(body, authorization)).toBe('duplicate');
    expect(w.participants[0].disconnectDeadline).toBe(deadline);
  });

  it('a join webhook inside the grace clears the deadline; an older event than our latest observation is ignored', async () => {
    const w = world();
    const left = await signed(w, ev('e2', 'participant_left', { participant: { identity: SECOND } }));
    await w.runtime.handleWebhook(left.body, left.authorization);
    expect(w.participants[1].disconnectDeadline).not.toBeNull();
    at(10_000);
    const joined = await signed(w, ev('e3', 'participant_joined', { participant: { identity: SECOND } }));
    expect(await w.runtime.handleWebhook(joined.body, joined.authorization)).toBe('processed');
    expect(w.participants[1]).toMatchObject({ audioConnected: true, disconnectDeadline: null });
    at(20_000);
    const stale = await signed(w, { ...ev('e4', 'participant_left', { participant: { identity: SECOND } }), createdAt: Math.floor(T0.getTime() / 1000) });
    expect(await w.runtime.handleWebhook(stale.body, stale.authorization)).toBe('ignored');
    expect(w.participants[1].audioConnected).toBe(true);
  });

  it('removes nonmembers, camera/screen publishers and any publisher outside an active debate', async () => {
    const w = world();
    const outsider = await signed(w, ev('e5', 'participant_joined', { participant: { identity: '2d7c5c74-6c5e-4a65-9caf-8caf4f7f8c03' } }));
    await w.runtime.handleWebhook(outsider.body, outsider.authorization);
    const camera = await signed(w, ev('e6', 'track_published', { participant: { identity: FIRST }, track: { source: 'CAMERA', type: 'VIDEO' } }));
    await w.runtime.handleWebhook(camera.body, camera.authorization);
    const mic = await signed(w, ev('e7', 'track_published', { participant: { identity: SECOND }, track: { source: 'MICROPHONE', type: 'AUDIO' } }));
    await w.runtime.handleWebhook(mic.body, mic.authorization);
    expect(w.calls.removed).toEqual(['2d7c5c74-6c5e-4a65-9caf-8caf4f7f8c03', FIRST]); // the active member's microphone is allowed
    w.session.endsAt = new Date(Date.now());
    const expired = await signed(w, ev('expired', 'track_published', { participant: { identity: SECOND }, track: { source: 'MICROPHONE', type: 'AUDIO' } }));
    await w.runtime.handleWebhook(expired.body, expired.authorization);
    expect(w.calls.removed).toContain(SECOND);
    w.calls.removed.length = 0;
    w.session.state = 'FINISHING';
    const late = await signed(w, ev('e8', 'track_published', { participant: { identity: SECOND }, track: { source: 'MICROPHONE', type: 'AUDIO' } }));
    await w.runtime.handleWebhook(late.body, late.authorization);
    expect(w.calls.removed).toContain(SECOND);
  });

  it('ignores the ASR service identity and unknown rooms', async () => {
    const w = world();
    const asr = await signed(w, ev('e9', 'participant_left', { participant: { identity: `asr_${SID}` } }));
    expect(await w.runtime.handleWebhook(asr.body, asr.authorization)).toBe('ignored');
    const other = await signed(w, { ...ev('e10', 'participant_left', { participant: { identity: FIRST } }), room: { name: 'somewhere-else' } });
    expect(await w.runtime.handleWebhook(other.body, other.authorization)).toBe('ignored');
    expect(w.participants[0].audioConnected).toBe(true);
  });

  it('is mounted before origin, rate-limit and JSON middleware, and fails closed without a runtime', async () => {
    const config = loadSecurityConfig({ NODE_ENV: 'test', LIVEKIT_API_KEY: KEY, LIVEKIT_API_SECRET: SECRET });
    const app = createApp({ config, audit: () => {}, roomService: {} as never, authenticateUser: (_q, _s, n) => n() });
    const closed = await request(app).post('/api/webhooks/livekit').set('Content-Type', 'application/webhook+json').send('{}');
    expect(closed.status).toBe(503);
    const handler = vi.fn(async (_req: unknown, res: { status: (n: number) => { json: (v: unknown) => void } }) => { res.status(200).json({ status: 'processed' }); });
    app.locals.sessionRuntime = { webhookRoute: handler };
    for (let i = 0; i < 100; i++) { // the shared LiveKit IP must never hit the per-IP limiter
      const r = await request(app).post('/api/webhooks/livekit').set('Content-Type', 'application/webhook+json').set('Origin', '').send('{"a":1}');
      expect(r.status).toBe(200);
    }
    expect(handler).toHaveBeenCalledTimes(100);
    // Wrong content type: the raw parser skips it, so the production handler rejects the empty body.
    const w = world();
    app.locals.sessionRuntime = w.runtime;
    const wrongType = await request(app).post('/api/webhooks/livekit').set('Content-Type', 'application/json').send('{}');
    expect(wrongType.status).toBe(400);
  });
});
