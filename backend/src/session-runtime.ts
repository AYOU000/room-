import { sessionEventSchema, transcriptRevisionSchema, type TranscriptRevision } from './room-contracts.js';
import { sessionEventSchema } from './room-contracts.js';
import { configuredEvidence } from './live-evidence.js';
import { EvaluationWorker } from './evaluation-worker.js';
import { configuredProvider } from './evaluation-provider.js';
import { PrismaEvaluationStore } from './evaluation-store.js';
import { prepareInput, type Members } from './evaluation-contracts.js';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { AccessToken, RoomServiceClient, TrackType, TrackSource, WebhookReceiver, type WebhookEvent } from 'livekit-server-sdk';
import { PrismaClient, type Prisma } from '@prisma/client';
import type { Express, RequestHandler } from 'express';
import type { Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { PrismaRoomLifecycleService, type RoomSnapshot } from './room-lifecycle.js';
import { AppError } from './security-errors.js';
import { emptyBodySchema, validateBody, uuidSchema, parseInput, parseEvent } from './security-validation.js';
import { LiveKitTranscription } from './livekit-transcription.js';
import { whisperLiveKit } from './whisper-livekit.js';
import type { Segment } from './transcript-buffer.js';
import type { SecurityConfig } from './security-config.js';

export function sessionRuntime(db: PrismaClient, service: PrismaRoomLifecycleService, config: SecurityConfig) {
  const store = new PrismaEvaluationStore(db);
  const worker = new EvaluationWorker(store, configuredProvider(), process.env.EVALUATION_CONSENT_VERSION, configuredEvidence());
  const internalUrl = process.env.LIVEKIT_INTERNAL_URL ?? 'http://livekit:7880';
  const rtcUrl = internalUrl.replace(/^http/, 'ws');
  const media = new RoomServiceClient(internalUrl, config.livekitApiKey, config.livekitApiSecret);
  const roomName = (id: string) => `room_${id}`;
  const clients = new Map<WebSocket, { user: string; session: string; authorization: string; alive: boolean }>();
  const openRecognizer = process.env.WHISPERLIVEKIT_URL ? whisperLiveKit(process.env.WHISPERLIVEKIT_URL) : undefined;
  const captures = new Map<string, LiveKitTranscription>();
  const eventQueues = new Map<string, { tail: Promise<void>; pending: number }>();
  let verifyAuthorization: ((header?: string) => Promise<string>) | undefined;
  let closeEvents: (() => void) | undefined;
  let stopped = false;

  async function member(sessionId: string, user: string, client: Prisma.TransactionClient = db) {
    const session = await client.debateSession.findUnique({ where: { id: sessionId }, include: { participants: true } });
    const participant = session?.participants.find(p => p.userId === user);
    if (!session || !participant) throw new AppError(404, 'NOT_FOUND');
    return { session, participant };
  }
  async function humanToken(id: string, user: string) {
    return db.$transaction(async tx => {
      const initial = await member(id, user, tx);
      await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${initial.session.roomId}::uuid FOR UPDATE`;
      const session = await tx.debateSession.findUniqueOrThrow({ where: { id }, include: { participants: true } });
      const participant = session.participants.find(p => p.userId === user);
      if (!participant) throw new AppError(404, 'NOT_FOUND');
      if (session.state !== 'WAITING' && !publishable(session)) throw new AppError(409, 'STATE_CONFLICT');
      if (!participant.isReady || !participant.consentAt || participant.consentVersion !== (process.env.CONSENT_VERSION ?? 'privacy-v1')) throw new AppError(403, 'FORBIDDEN');
      const token = new AccessToken(config.livekitApiKey, config.livekitApiSecret, { identity: user, ttl: '5m' });
      token.addGrant({ roomJoin: true, room: roomName(id), canPublish: session.state === 'ACTIVE', canPublishSources: [TrackSource.MICROPHONE], canSubscribe: true, canPublishData: false, canUpdateOwnMetadata: false, roomAdmin: false, roomRecord: false });
      await tx.debateSession.update({ where: { id }, data: { mediaGrantExpiresAt: new Date(Date.now() + 300000), mediaClosed: false } });
      return { sessionId: id, participantId: user, roomName: roomName(id), grantMode: session.state === 'ACTIVE' ? 'active' : 'preflight', token: await token.toJwt(), serverUrl: config.livekitPublicUrl };
    });
  }
  // Trusted M4 process only. Re-read publications after reconnect; track SIDs can change.
  async function asrTracks(id: string) {
    const session = await db.debateSession.findUnique({ where: { id }, include: { participants: true } });
    if (!session || session.state !== 'ACTIVE') throw new AppError(409, 'STATE_CONFLICT');
    const peers = await media.listParticipants(roomName(id));
    return peers.flatMap(peer => {
      const owner = session.participants.find(p => p.userId === peer.identity);
      if (!owner) return [];
      return peer.tracks.filter(t => t.type === TrackType.AUDIO && t.source === TrackSource.MICROPHONE)
        .map(t => ({ sessionId: id, trackSid: t.sid, ownerIdentity: peer.identity, participantId: owner.userId, slot: owner.slot }));
    });
  }
  const preflightSchema = z.strictObject({ microphoneReady: z.boolean() });
  function routes(app: Express, authenticate: RequestHandler) {
    // Revoke media right after a successful finish instead of waiting for the next 1 s tick.
    app.use('/api/sessions/:sessionId/finish', (req, res, next) => {
      res.on('finish', () => {
        const id = uuidSchema.safeParse(req.params.sessionId);
        if (req.method === 'POST' && res.statusCode === 200 && id.success) void closeMedia(id.data).catch(() => {});
      });
      next();
    app.get('/api/sessions/:sessionId/result', authenticate, async (req, res, next) => {
      if (Object.keys(req.query).length === 1 && ['frontend','dto'].includes(String(req.query.view))) return next('route');
      const sessionId = parseInput(uuidSchema, req.params.sessionId);
      const userId = parseInput(uuidSchema, res.locals.authenticatedUserId);
      parseInput(emptyBodySchema, req.query);
      res.set('Cache-Control', 'private, no-store').json(await store.result(sessionId, userId));
    });
    app.get('/api/sessions/:sessionId/transcript', authenticate, async (req, res) => {
      const id = parseInput(uuidSchema, req.params.sessionId);
      const user = res.locals.authenticatedUserId as string;
      const { session } = await member(id, user);
      if (!publishable(session)) throw new AppError(409, 'STATE_CONFLICT');
      const capture = captures.get(id);
      if (capture && !capture.active) throw new AppError(409, 'STATE_CONFLICT');
      const segments = capture?.buffer.snapshot(user);
      res.set('Cache-Control', 'no-store').json({
        sessionId: id, sequence: session.eventSequence, segments: segments ?? [],
        status: transcriptStatus(id),
      });
    });
    app.post('/api/sessions/:sessionId/audio-preflight', authenticate, validateBody(preflightSchema), async (req, res) => {
      const id = parseInput(uuidSchema, req.params.sessionId);
      const user = res.locals.authenticatedUserId as string;
      const { session } = await member(id, user);
      if (!['WAITING', 'ACTIVE'].includes(session.state)) throw new AppError(409, 'STATE_CONFLICT');
      const connected = await media.listParticipants(roomName(id));
      if (!connected.some(p => p.identity === user)) throw new AppError(409, 'AUDIO_NOT_CONNECTED');
      await db.sessionParticipant.updateMany({ where: { sessionId: id, userId: user, session: { state: { in: ['WAITING', 'ACTIVE'] } } }, data: { microphoneReady: req.body.microphoneReady, audioConnected: true, audioObservedAt: new Date() } });
      res.status(204).end();
    });
    app.post('/api/sessions/:sessionId/media-token' , authenticate, validateBody(emptyBodySchema), async (req, res) => {
      const id = parseInput(uuidSchema, req.params.sessionId);
      res.json(await humanToken(id, res.locals.authenticatedUserId));
    });
  }
  // Server-only API: never mount this function on a browser-accessible route.
  async function asrAccess(id: string) {
    return db.$transaction(async tx => {
      const initial = await tx.debateSession.findUnique({ where: { id } });
      if (!initial) throw new AppError(404, 'NOT_FOUND');
      await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${initial.roomId}::uuid FOR UPDATE`;
      const session = await tx.debateSession.findUniqueOrThrow({ where: { id } });
      if (!publishable(session)) throw new AppError(409, 'STATE_CONFLICT');
      const token = new AccessToken(config.livekitApiKey, config.livekitApiSecret, { identity: `asr_${id}`, ttl: '5m' });
      token.addGrant({ roomJoin: true, room: roomName(id), canPublish: false, canSubscribe: true, canPublishData: false, canUpdateOwnMetadata: false, roomAdmin: false, roomRecord: false, hidden: true });
      await tx.debateSession.update({ where: { id }, data: { mediaGrantExpiresAt: new Date(Date.now() + 300000), mediaClosed: false } });
      const participants = await tx.sessionParticipant.findMany({ where: { sessionId: id }, select: { userId: true, slot: true }, orderBy: { slot: 'asc' } });
      return { sessionId: id, roomName: roomName(id), token: await token.toJwt(),
        owners: participants.map(p => ({ ownerIdentity: p.userId, participantId: p.userId, slot: p.slot })) };
    });
  }
  async function encode(id: string, type: 'session.state' | 'transcript.revision', payload: unknown) {
    const row = await db.debateSession.update({ where: { id }, data: { eventSequence: { increment: 1 } }, select: { eventSequence: true } });
    return JSON.stringify(sessionEventSchema.parse({ event_id: randomUUID(), session_id: id, type, sequence: row.eventSequence, server_time: new Date().toISOString(), payload }));
  }
  async function broadcast(id: string, type: 'session.state' | 'transcript.revision', payload: unknown, only?: WebSocket) {
    const event = await encode(id, type, payload);
    for (const [socket, subscription] of clients) if (subscription.session === id && socket.readyState === WebSocket.OPEN && (!only || socket === only)) {
      try { await member(id, subscription.user); } catch { socket.close(1008); continue; }
      if (socket.bufferedAmount > 65536) socket.close(1013); else socket.send(event);
    }
  }
  // Ephemeral relay buffer only: latest revision per segment, in memory, dropped when the session leaves ACTIVE.
  // Nothing here is persisted or logged (privacy). M4 keeps its own copy for evaluation.
  const MAX_SEGMENTS = 2000;
  const transcripts = new Map<string, Map<string, TranscriptRevision>>();
  /** Trusted M4 adapter only. Returns false for duplicate/stale revisions (nothing is relayed). */
  async function publishTranscript(id: string, input: unknown): Promise<boolean> {
    const segment = transcriptRevisionSchema.parse(input);
    const session = await db.debateSession.findUnique({ where: { id }, include: { participants: true } });
    const draining = session?.state === 'FINISHING' && !session.captureComplete && !!session.endedAt && Date.now() < session.endedAt.getTime() + CAPTURE_DRAIN_MS;
    if (!session || (session.state !== 'ACTIVE' && !draining)) throw new AppError(409, 'STATE_CONFLICT');
    if (segment.participant_id !== null && !session.participants.some(p => p.userId === segment.participant_id)) throw new AppError(422, 'INVALID_INPUT');
    let buffer = transcripts.get(id);
    if (!buffer) transcripts.set(id, buffer = new Map());
    const previous = buffer.get(segment.segment_id);
    if (previous && (previous.revision >= segment.revision || previous.is_final)) return false;
    if (!previous && buffer.size >= MAX_SEGMENTS) throw new AppError(429, 'RATE_LIMITED');
    buffer.set(segment.segment_id, segment);
    await broadcast(id, 'transcript.revision', segment);
    return true;
  }
  // Evaluation status relay. Without a registered adapter, finalization marks evaluation unavailable.
  let evaluationAdapter = false;
  const evaluationMoves: Record<string, string[]> = { PENDING: ['PROCESSING', 'FAILED', 'UNAVAILABLE'], PROCESSING: ['COMPLETED', 'FAILED'] };
  /** Trusted M4 adapter only. Idempotent; illegal transitions throw. */
  async function setEvaluationStatus(id: string, next: 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'UNAVAILABLE') {
    const session = await db.debateSession.findUnique({ where: { id } });
    if (!session) throw new AppError(404, 'NOT_FOUND');
    if (session.evaluationStatus === next) return;
    if (!evaluationMoves[session.evaluationStatus]?.includes(next)) throw new AppError(409, 'STATE_CONFLICT');
    const changed = await db.debateSession.updateMany({ where: { id, evaluationStatus: session.evaluationStatus }, data: { evaluationStatus: next } });
    if (changed.count === 0) throw new AppError(409, 'STATE_CONFLICT');
    await broadcast(id, 'session.state', await service.readRoom(session.roomId, (await db.room.findUniqueOrThrow({ where: { id: session.roomId } })).creatorId, new Date()));
  }
  // ---- Interruption, shutdown and finalization (M2-W5) ---------------------------------------------
  const DISCONNECT_GRACE_MS = 60_000;   // proposed SRS default; the debate timer is never paused
  const CAPTURE_DRAIN_MS = 5_000;       // max wait for final ASR output before freezing the transcript
  const FINALIZE_HOOK_TIMEOUT_MS = 5_000;
  const MAX_FINALIZE_ATTEMPTS = 3;
  const ignoreNotFound = (error: { code?: string; status?: number }) => {
    if (error?.code !== 'not_found' && error?.status !== 404) throw error;
  };

  /**
   * M4 finalization contract (PROPOSED, confirm with Member 4). The runtime calls this at most once per
   * session after the capture drain, only for sessions that were ACTIVE. The callback must return as soon as
   * M4 has accepted the job (never wait for LLM scoring); ENDED does not depend on evaluation. It must be
   * idempotent per sessionId: a throw/timeout is retried up to 3 times, and a timed-out call may have run.
   */
  type FinalizeInfo = { sessionId: string; endReason: string | null; endedAt: Date | null; participants: { participantId: string; slot: number }[] };
  let finalizer: ((info: FinalizeInfo) => Promise<void>) | null = null;
  function registerFinalizer(fn: (info: FinalizeInfo) => Promise<void>) { finalizer = fn; evaluationAdapter = true; }

  /** M4 signals that the last ASR segments are published; finalization may proceed before the 5 s cap. */
  async function markCaptureComplete(id: string) {
    await db.debateSession.updateMany({ where: { id, state: { in: ['ACTIVE', 'FINISHING'] } }, data: { captureComplete: true } });
  }

  /** Idempotent. Revokes publication first, then removes every human and deletes the media room. */
  async function closeMedia(id: string) {
    const name = roomName(id);
    const peers = await media.listParticipants(name).catch(error => { ignoreNotFound(error); return []; });
    for (const peer of peers) {
      await media.updateParticipant(name, peer.identity, undefined, { canPublish: false, canPublishData: false, canSubscribe: false }).catch(() => {});
      await media.removeParticipant(name, peer.identity).catch(ignoreNotFound);
    }
    await media.deleteRoom(name).catch(ignoreNotFound);
  }

  /** Shared by the poll loop and the webhook path. A reconnect inside the grace clears the deadline. */
  async function applyPresence(sessionId: string, userId: string, present: boolean, now: Date) {
    await service.markAudioConnection(sessionId, userId, present); // clears disconnectDeadline when present
    if (present) return;
    const row = await db.sessionParticipant.findUnique({ where: { sessionId_userId: { sessionId, userId } }, include: { session: true } });
    if (!row || row.session.state !== 'ACTIVE') return;
    if (!row.disconnectDeadline) {
      await db.sessionParticipant.updateMany({ where: { id: row.id, disconnectDeadline: null }, data: { disconnectDeadline: new Date(now.getTime() + DISCONNECT_GRACE_MS) } });
    }
    const observed = await db.sessionParticipant.findUniqueOrThrow({ where: { id: row.id } });
    if (observed.disconnectDeadline && observed.disconnectDeadline <= now) await service.endSession(sessionId, 'DISCONNECT', now);
  }

  /** Runs every tick for FINISHING sessions; safe to repeat. Produces at most one successful M4 trigger. */
  async function finalize(id: string, now: Date) {
    const session = await db.debateSession.findUnique({ where: { id }, include: { participants: true } });
    if (!session || session.state !== 'FINISHING') return;
    const drained = session.captureComplete || !session.endedAt || now.getTime() >= session.endedAt.getTime() + CAPTURE_DRAIN_MS;
    if (!drained) return; // still inside the bounded ASR drain; the next tick re-checks
    transcripts.delete(id); // freeze: nothing more is relayed and the memory buffer is discarded
    if (finalizer) {
      const alreadyTriggered = session.finalizationTriggeredAt !== null;
      const priorAttempts = session.finalizationAttempts; // snapshot: later reads may already include our claim
      let accepted = alreadyTriggered;
      if (!alreadyTriggered && priorAttempts < MAX_FINALIZE_ATTEMPTS) {
        const claim = await db.debateSession.updateMany({
          where: { id, state: 'FINISHING', finalizationTriggeredAt: null },
          data: { finalizationTriggeredAt: now, finalizationAttempts: { increment: 1 } },
        });
        if (claim.count !== 1) return; // another worker owns the trigger
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            finalizer({ sessionId: id, endReason: session.endReason?.toLowerCase() ?? null, endedAt: session.endedAt, participants: session.participants.map(p => ({ participantId: p.userId, slot: p.slot })) }),
            new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('finalizer timeout')), FINALIZE_HOOK_TIMEOUT_MS); }),
          ]);
          accepted = true;
        } catch {
          await db.debateSession.updateMany({ where: { id, finalizationTriggeredAt: now }, data: { finalizationTriggeredAt: null } });
          if (priorAttempts + 1 < MAX_FINALIZE_ATTEMPTS) return; // retry on the next tick
        } finally { clearTimeout(timer); }
      }
      // Never accepted after all attempts: end anyway, and never imply a score exists.
      if (!accepted) await db.debateSession.updateMany({ where: { id, evaluationStatus: 'PENDING' }, data: { evaluationStatus: 'FAILED' } });
    } else if (!evaluationAdapter) {
      await db.debateSession.updateMany({ where: { id, evaluationStatus: 'PENDING' }, data: { evaluationStatus: 'UNAVAILABLE' } });
    }
    await service.completeFinalization(id); // FINISHING -> ENDED, independent of LLM completion
  }

  // LiveKit webhooks: verified signature (JWT + body hash), deduplicated by event id, and only ever a
  // hint. The poll loop remains the source of truth, so a dropped or stale webhook cannot corrupt state.
  async function handleWebhook(body: string, authorization: string | undefined): Promise<'processed' | 'duplicate' | 'ignored'> {
    if (!config.livekitApiKey || !config.livekitApiSecret) throw new AppError(503, 'SERVICE_UNAVAILABLE');
    let event;
    try { event = await new WebhookReceiver(config.livekitApiKey, config.livekitApiSecret).receive(body, authorization); }
    catch { throw new AppError(401, 'UNAUTHENTICATED'); }
    if (!event.id || event.id.length > 128) throw new AppError(400, 'INVALID_INPUT');
    try { await db.mediaWebhookEvent.create({ data: { id: event.id } }); }
    catch (error) {
      if (error instanceof Error && 'code' in error && (error as { code?: string }).code === 'P2002') return 'duplicate';
      throw error;
    }
    try { return await applyWebhook(event); }
    catch (error) { await db.mediaWebhookEvent.deleteMany({ where: { id: event.id } }).catch(() => {}); throw error; } // let LiveKit retry
  }
  async function applyWebhook(event: WebhookEvent): Promise<'processed' | 'ignored'> {
    const match = /^room_([0-9a-f-]{36})$/.exec(event.room?.name ?? '');
    const identity = event.participant?.identity;
    if (!match || !identity || identity.startsWith('asr_') || !uuidSchema.safeParse(match[1]).success) return 'ignored';
    const sessionId = match[1]!;
    const session = await db.debateSession.findUnique({ where: { id: sessionId }, include: { participants: true } });
    if (!session) return 'ignored';
    const participant = session.participants.find(p => p.userId === identity);
    const name = roomName(sessionId);
    const now = new Date();
    if (!participant) { // not a member of this debate: never allowed to stay
      if (event.event === 'participant_joined' || event.event === 'track_published') await media.removeParticipant(name, identity).catch(ignoreNotFound);
      return 'processed';
    }
    if (event.event === 'participant_joined' || event.event === 'participant_left') {
      const eventMs = Number(event.createdAt) * 1000;
      // An older event than our latest direct observation is superseded by that observation.
      if (participant.audioObservedAt && eventMs < participant.audioObservedAt.getTime()) return 'ignored';
      await applyPresence(sessionId, identity, event.event === 'participant_joined', now);
      return 'processed';
    }
    if (event.event === 'track_published') {
      const microphone = event.track?.source === TrackSource.MICROPHONE && event.track?.type === TrackType.AUDIO;
      if (!microphone || session.state !== 'ACTIVE') await media.removeParticipant(name, identity).catch(ignoreNotFound);
      return 'processed';
    }
    return 'ignored';
  }
  const webhookRoute: RequestHandler = async (req, res) => {
    const body = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    if (!body) throw new AppError(400, 'INVALID_JSON');
    res.status(200).json({ status: await handleWebhook(body, req.get('authorization')) });
  };

  async function asrToken(id: string) { return (await asrAccess(id)).token; }

  function transcriptStatus(id: string) {
    const capture = captures.get(id);
    if (!capture?.active) return 'unavailable';
    return capture.degraded ? 'degraded' : 'capturing';
  }

  function publishable(session: { state: string; endsAt: Date | null }) {
    return session.state === 'ACTIVE' && !!session.endsAt && session.endsAt.getTime() > Date.now();
  }
  function enqueue(id: string, send: () => Promise<void>, limit = Infinity): Promise<void> | undefined {
    const queue = eventQueues.get(id) ?? { tail: Promise.resolve(), pending: 0 };
    if (queue.pending >= limit) return;
    queue.pending++;
    eventQueues.set(id, queue);
    const task = queue.tail.then(send);
    queue.tail = task.catch(() => {}).finally(() => {
      if (--queue.pending === 0) eventQueues.delete(id);
    });
    return task;
  }

  async function broadcast(id: string, type: 'session.state' | 'transcript.segment', readPayload: () => unknown) {
    if (![...clients.values()].some(subscription => subscription.session === id)) return;
    const row = await db.debateSession.update({ where: { id }, data: { eventSequence: { increment: 1 } }, select: { eventSequence: true } });
    const envelope = {
      event_id: randomUUID(), session_id: id, type, sequence: row.eventSequence,
      server_time: new Date().toISOString(),
    };
    await Promise.all([...clients].map(async ([socket, subscription]) => {
      if (subscription.session !== id || socket.readyState !== WebSocket.OPEN) return;
      try {
        const user = await verifyAuthorization?.(subscription.authorization);
        if (user !== subscription.user) throw new Error('Invalid event identity');
        const { session } = await member(id, user);
        if (type === 'transcript.segment' && (!publishable(session) || !captures.get(id)?.active)) return;
        if (socket.readyState !== WebSocket.OPEN || clients.get(socket) !== subscription) return;
        if (socket.bufferedAmount > 65536) socket.close(1013);
        else {
          // Retain only the revision identifier while authentication or membership I/O is pending.
          const payload = readPayload();
          if (payload) socket.send(JSON.stringify(sessionEventSchema.parse({ ...envelope, payload })),
            error => { if (error) socket.terminate(); });
        }
      } catch {
        socket.close(1008);
      }
    }));
  }

  function broadcastState(id: string, roomId: string, user: string) {
    const task = enqueue(id, async () => {
      if (![...clients.values()].some(subscription => subscription.session === id)) return;
      const snapshot = await service.readRoom(roomId, user, new Date());
      await broadcast(id, 'session.state', () => ({
        ...snapshot,
        session: { ...snapshot.session, transcriptStatus: transcriptStatus(id) },
      }));
    }, 64);
    return task ?? Promise.reject(new Error('Session delivery queue full'));
  }

  function startCapture(id: string, members: string[], startedAt: Date | null, endsAt: Date | null, recovered = false) {
    if (stopped || !openRecognizer || captures.has(id) || !startedAt || !endsAt || endsAt.getTime() <= Date.now() ||
        members.length !== 2) return;
    const capture = new LiveKitTranscription(id, members, startedAt.getTime(), endsAt.getTime(), openRecognizer,
      ({ segmentId, revision }: Segment) => {
        const task = enqueue(id, () => broadcast(id, 'transcript.segment',
          () => captures.get(id)?.buffer.revision(segmentId, revision)), 64);
        const reconnect = () => {
          for (const [socket, subscription] of clients) {
            if (subscription.session === id) socket.close(1013);
          }
        };
        if (task) void task.catch(reconnect);
        else reconnect();
      }, () => {
        if (captures.get(id) === capture) captures.delete(id);
      });
    if (recovered) capture.buffer.markGap();
    captures.set(id, capture);
    void capture.connect(rtcUrl, () => asrToken(id));
  }

  async function finishCapture(id: string, endedAt: Date | null, topic: string, members: Members | null) {
    const capture = captures.get(id);
    if (!capture) return { input: null, captureComplete: false };
    try {
      if (!endedAt || !members) return { input: null, captureComplete: false };
      await capture.finish(endedAt.getTime());
      const segments = capture.buffer.evaluationInput();
      return { input: segments ? prepareInput(topic, segments, members) : null,
        captureComplete: capture.buffer.captureComplete };
    } finally {
      capture.dispose();
      captures.delete(id);
    }
  }

  function onSessionState(snapshot: RoomSnapshot) {
    const { session, participants } = snapshot;
    if (session.state === 'active') {
      startCapture(session.id, participants.map(p => p.participantId), session.startedAt, session.endsAt);
    } else if (session.state === 'finishing' && session.endedAt) {
      void captures.get(session.id)?.finish(session.endedAt.getTime());
    }
  }

  function shutdown() {
    stopped = true;
    worker.shutdown();
    closeEvents?.();
    for (const capture of captures.values()) capture.dispose();
    captures.clear();
  }
  // Single capture worker. Sessions already running at boot have lost their official input.
  let recoveryCutoff: Date | undefined = new Date();
  let busy = false;
  let ticks = 0;
  async function tick() {
    if (busy || stopped) return;
    busy = true;
    try {
      const now = new Date();
      if (++ticks % 60 === 0) await db.mediaWebhookEvent.deleteMany({ where: { receivedAt: { lt: new Date(now.getTime() - 86_400_000) } } }).catch(() => {});
      const sessions = await db.debateSession.findMany({ where: { OR: [{ state: { in: ['WAITING', 'ACTIVE', 'FINISHING'] } }, { state: { in: ['ENDED', 'CANCELLED'] }, mediaClosed: false }] }, include: { room: true, participants: true } });
      for (const session of sessions) {
      await store.reconcile(recoveryCutoff);
      recoveryCutoff = undefined;
      const sessions = await db.debateSession.findMany({ where: { OR: [{ state: { in: ['WAITING', 'ACTIVE', 'FINISHING'] } }, { state: { in: ['ENDED', 'CANCELLED'] }, OR: [{ mediaClosed: false }, { evaluationStatus: 'PENDING' }] }] }, include: { room: true, participants: { orderBy: { slot: 'asc' } } } });
      await Promise.all(sessions.map(async session => {
        try {
          if (session.state === 'WAITING' && session.room.inviteExpiresAt <= now) await service.cancelRoom(session.roomId, session.room.creatorId, now);
          if (session.state === 'ACTIVE' && session.endsAt && session.endsAt <= now) await service.endSession(session.id, 'TIMER', now);
          let current = await db.debateSession.findUniqueOrThrow({ where: { id: session.id } });
          if (publishable(current)) {
            startCapture(session.id, session.participants.map(p => p.userId), current.startedAt, current.endsAt, true);
          }
          if (current.state === 'WAITING' || current.state === 'ACTIVE') {
            const connected = await media.listParticipants(roomName(session.id)).catch(error => { ignoreNotFound(error); return []; });
            const membership = await db.sessionParticipant.findMany({ where: { sessionId: session.id }, select: { userId: true } });
            for (const peer of connected) {
              if (!membership.some(p => p.userId === peer.identity) && !(current.state === 'ACTIVE' && peer.identity === `asr_${session.id}`)) {
                await media.removeParticipant(roomName(session.id), peer.identity);
              }
            }
            for (const participant of session.participants) {
              if (current.state === 'ACTIVE' && participant.disconnectDeadline && participant.disconnectDeadline <= now) {
                await service.endSession(session.id, 'DISCONNECT', now);
                break;
              }
              await applyPresence(session.id, participant.userId, connected.some(p => p.identity === participant.userId), now);
            }
          }
          current = await db.debateSession.findUniqueOrThrow({ where: { id: session.id } });
          if (['FINISHING', 'ENDED', 'CANCELLED'].includes(current.state)) {
            await closeMedia(session.id);
            await finalize(session.id, now);
            const ids = session.participants.map(p => p.userId);
            const members: Members | null = ids.length === 2 ? [ids[0], ids[1]] : null;
            const capture = await finishCapture(session.id, current.state === 'FINISHING' ? current.endedAt : null, current.topicSnapshot, members);
            if (current.evaluationStatus === 'PENDING' && current.endedAt) {
              const claimed = worker.submit({ sessionId: session.id, endedAt: current.endedAt,
                captureComplete: capture.captureComplete, members }, capture.input);
              capture.input = null;
              await claimed;
            }
            await media.deleteRoom(roomName(session.id)).catch(error => {
              if (error?.code !== 'not_found' && error?.status !== 404) throw error;
            });
            await service.completeFinalization(session.id);
            // Keep closing a room recreated by an already-issued token until its grant expires.
            if (!current.mediaGrantExpiresAt || current.mediaGrantExpiresAt <= now) await db.debateSession.update({ where: { id: session.id }, data: { mediaClosed: true } });
          }
          // Delivery failures must not terminate an otherwise healthy session.
          void broadcastState(session.id, session.roomId, session.room.creatorId)?.catch(() => {
            for (const [socket, client] of clients) if (client.session === session.id) socket.close(1013);
          });
        } catch {
          // A failed media dependency cannot leave an active discussion running indefinitely.
          await service.endSession(session.id, 'SERVICE_FAILURE', now).catch(() => {});
          await finalize(session.id, now).catch(() => {});
          await finishCapture(session.id, null, session.topicSnapshot, null);
          await service.endSession(session.id, 'SERVICE_FAILURE', now);
          if (session.state === 'FINISHING') await service.completeFinalization(session.id);
        }
      }));
    } finally { busy = false; }
  }
  function attach(server: Server, verify: (header?: string) => Promise<string>) {
    verifyAuthorization = verify;
    const wss = new WebSocketServer({ server, path: '/api/events', maxPayload: 16384, verifyClient: (info: { origin: string }) => config.allowedOrigins.includes(info.origin) });
    wss.on('connection', socket => {
      if (wss.clients.size > 100) { socket.close(1013); return; }
      socket.on('error', () => socket.terminate());
      socket.on('pong', () => { const c = clients.get(socket); if (c) c.alive = true; });
      const timeout = setTimeout(() => socket.close(1008), 5000);
      let received = false;
      socket.on('message', async data => {
        if (received) { socket.close(1008); return; }
        received = true;
        try {
          const input = parseEvent(z.strictObject({ authorization: z.string().min(8).max(8192), session_id: uuidSchema }), data.toString());
          const user = await verify(input.authorization);
          const session = uuidSchema.parse(input.session_id);
          const { session: state } = await member(session, user);
          if (socket.readyState !== WebSocket.OPEN) return;
          if ([...clients.values()].filter(c => c.user === user).length >= 4) throw new AppError(429, 'RATE_LIMITED');
          clients.set(socket, { user, session, authorization: input.authorization, alive: true });
          const { session: state } = await member(session, user);
          await broadcast(session, 'session.state', await service.readRoom(state.roomId, user, new Date()));
          // Reconnect/late join: replay the live buffer to this socket only; clients dedupe by segment revision.
          for (const segment of transcripts.get(session)?.values() ?? []) await broadcast(session, 'transcript.revision', segment, socket);
          clearTimeout(timeout);
          await broadcastState(session, state.roomId, user);
        } catch { socket.close(1008); }
      });
      socket.on('close', () => { clearTimeout(timeout); clients.delete(socket); });
    });
    const heartbeat = setInterval(() => {
      for (const [socket, client] of clients) {
        if (!client.alive) { socket.terminate(); continue; }
        client.alive = false;
        void verify(client.authorization).then(() => member(client.session, client.user)).then(() => socket.ping()).catch(() => socket.close(1008));
      }
    }, 15000);
    heartbeat.unref();
    const timer = setInterval(() => void tick().catch(() => console.error('Session reconciliation failed')), 1000);
    timer.unref();
    closeEvents = () => {
      closeEvents = undefined;
      clearInterval(timer);
      clearInterval(heartbeat);https://github.com/AYOU000/room-/pull/20/conflict?name=backend%252Fsrc%252Fsession-runtime.ts&ancestor_oid=aa7c1e41e65fca60ea5f693a31033b9ddc8bb52f&base_oid=be9a1557af0bd4996eb3d2726e20aada50116f6c&head_oid=6eee6221eb271cd9bd3ef3321458dfe40d798c98
      for (const socket of wss.clients) socket.terminate();
      wss.close();
    };
    server.on('close', shutdown);
    void tick().catch(() => console.error('Session recovery failed'));
  }
  return { routes, attach, asrTracks, asrAccess, asrToken: async (id: string) => (await asrAccess(id)).token, tick,
    publishTranscript, setEvaluationStatus, registerEvaluationAdapter: () => { evaluationAdapter = true; },
    registerFinalizer, markCaptureComplete, closeMedia, finalize, applyPresence, handleWebhook, webhookRoute };
  return { routes, attach, asrTracks, asrAccess, asrToken, tick, onSessionState, shutdown };
}
