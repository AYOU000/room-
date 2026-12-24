import type { AudioFrame, Room, RemoteTrack, RemoteTrackPublication } from '@livekit/rtc-node' with { 'resolution-mode': 'import' };
import { SRS_DRAIN_LIMIT_MS } from './capture-diagnostics.js';
import { TranscriptBuffer, type Recognition, type Segment } from './transcript-buffer.js';
import { TranscriptionAdapter, type OpenRecognizer, type Recognizer } from './transcription-adapter.js';

const PCM_BYTES_PER_MS = 32;
const COVERAGE_TOLERANCE_MS = 1500;

type Coverage = { startMs?: number; bytes: number; lastFrameAt?: number; recognizerReady?: boolean;
  lastAcceptedAt?: number; maxLagMs?: number; lastFinalMs?: number };
type TimedFrame = { frame: ReadableStreamReadResult<AudioFrame>; receivedAt: number };

/** Owns the RTC and ASR resources for one active session. */
export class LiveKitTranscription {
  readonly buffer: TranscriptBuffer;
  private readonly adapter: TranscriptionAdapter;
  private readonly tracks = new Map<string, { owner: string; track: RemoteTrack; stop: () => void }>();
  private readonly coverage = new Map<string, Coverage>();
  private deadline?: ReturnType<typeof setTimeout>;
  private room?: Room;
  private expiry?: ReturnType<typeof setTimeout>;
  private closing = false;
  private deadlineMs: number;
  private readonly mutedSlots = new Set<number>();

  constructor(id: string, private readonly members: readonly string[],
    private startedAt: number, private endsAt: number,
    private readonly open: OpenRecognizer, publish: (segment: Segment) => void, private readonly onExpiry: () => void,
    private preparing = false) {
    this.deadlineMs = endsAt;
    this.buffer = new TranscriptBuffer(id, members, endsAt - startedAt);
    this.adapter = new TranscriptionAdapter(this.buffer, open, publish);
    if (!preparing) this.armDeadline();
  }

  get isPreparing() { return this.preparing && !this.closing; }
  preparingFor(members: readonly string[]) {
    return this.isPreparing && this.members.length === members.length && this.members.every(id => members.includes(id));
  }
  get active() { return !this.closing && (this.preparing || Date.now() < this.deadlineMs); }

  private armDeadline() {
    this.deadline = setTimeout(() => { void this.finish(this.endsAt); }, Math.max(0, this.endsAt - Date.now()));
    this.deadline.unref();
  }

  /** No preparation PCM reaches ASR or the canonical buffer. Both real tracks
   * and both recognizers must be ready before the authoritative clock starts. */
  async waitUntilReady(timeoutMs = 10_000) {
    const expires = Date.now() + timeoutMs;
    while (this.isPreparing && this.buffer.captureComplete && Date.now() < expires) {
      if (this.members.every(id => {
        const c = this.coverage.get(id);
        return c?.recognizerReady && c.lastFrameAt !== undefined && Date.now() - c.lastFrameAt <= 100;
      })) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Capture startup barrier failed');
  }

  activate(startedAt: number, endsAt: number) {
    if (!this.isPreparing || endsAt - startedAt !== this.buffer.durationMs) throw new Error('Invalid capture activation');
    this.startedAt = startedAt;
    this.endsAt = this.deadlineMs = endsAt;
    this.preparing = false;
    this.armDeadline();
  }

  get degraded() {
    return !this.buffer.captureComplete || (Date.now() - this.startedAt > COVERAGE_TOLERANCE_MS &&
      this.members.some(member => this.coverage.get(member)?.startMs === undefined));
  }

  async connect(url: string, token: () => Promise<string>) {
    try {
      const rtc = await import('@livekit/rtc-node');
      const credential = await token();
      if (this.closing) return;
      const room = new rtc.Room();
      this.room = room;
      const subscribe = (publication: RemoteTrackPublication, identity: string) => {
        if (!this.active || publication.kind !== rtc.TrackKind.KIND_AUDIO ||
            publication.source !== rtc.TrackSource.SOURCE_MICROPHONE) return;
        if (!this.members.includes(identity)) {
          this.buffer.markGap('INVALID_TRACK');
          return;
        }
        try { publication.setSubscribed(true); } catch { this.buffer.markGap('RTC_SUBSCRIPTION_FAILED'); }
      };
      room.on(rtc.RoomEvent.TrackPublished, (publication, participant) => subscribe(publication, participant.identity));
      room.on(rtc.RoomEvent.TrackSubscribed, (track, publication, participant) => {
        const trackId = publication.sid;
        if (!trackId || !this.active || !this.members.includes(participant.identity) ||
            publication.source !== rtc.TrackSource.SOURCE_MICROPHONE ||
            !(track instanceof rtc.RemoteAudioTrack) || this.tracks.has(trackId)) return;
        if ([...this.tracks.values()].some(entry => entry.owner === participant.identity)) {
          this.buffer.markGap('DUPLICATE_TRACK');
          try { publication.setSubscribed(false); } catch { this.buffer.markGap('RTC_SUBSCRIPTION_FAILED'); }
          return;
        }
        let retry: ReturnType<typeof setTimeout> | undefined;
        let stopReader: (() => void) | undefined;
        const owner = participant.identity;
        if (publication.muted) this.mutedSlots.add(this.members.indexOf(owner) + 1);
        const entry = { owner, track, stop() { clearTimeout(retry); stopReader?.(); } };
        this.tracks.set(trackId, entry);
        let retryMs = 1000;
        const capture = async () => {
          if (!this.active || this.tracks.get(trackId) !== entry) return;
          try {
            const reader = new rtc.AudioStream(track, { sampleRate: 16000, numChannels: 1, frameSizeMs: 20 }).getReader();
            stopReader = () => { void reader.cancel().catch(() => this.buffer.markGap('RTC_READ_FAILED')); };
            const first = reader.read().then(frame => ({ frame, receivedAt: Date.now() }), () => null);
            const coverage: Coverage = { bytes: 0 };
            if (this.coverage.has(owner)) this.buffer.markGap('TRACK_INTERRUPTED');
            this.coverage.set(owner, coverage);
            const open: OpenRecognizer = async (receive, signal, fail) => {
              const recognizer = await this.open(value => {
              // Each fresh provider stream has a new PCM clock anchored to live RTC.
              const line = value as Recognition;
              const offset = coverage.startMs ?? 0;
              if (line.isFinal && Number.isSafeInteger(line.endMs)) {
                coverage.lastFinalMs = Math.max(coverage.lastFinalMs ?? 0, offset + line.endMs);
              }
              retryMs = 1000;
              receive({ ...line, startMs: offset + line.startMs, endMs: offset + line.endMs });
              }, signal, fail);
              coverage.recognizerReady = true;
              return this.withEndBoundary(recognizer, coverage);
            };
            await this.adapter.consume({
              trackId, ownerIdentity: owner, source: 'microphone',
              frames: this.frames(reader, coverage, first), stopFrames: stopReader,
            }, open);
          } catch {
            this.buffer.markGap('RTC_READ_FAILED');
          } finally {
            stopReader?.();
            stopReader = undefined;
          }
          if (this.active && this.tracks.get(trackId) === entry) {
            this.buffer.markGap('TRACK_INTERRUPTED');
            retry = setTimeout(() => void capture(), retryMs);
            retry.unref();
            retryMs = Math.min(retryMs * 2, 8000);
          }
        };
        void capture();
      });
      room.on(rtc.RoomEvent.TrackUnsubscribed, (track, publication, participant) => {
        const id = publication.sid;
        const entry = id && this.tracks.get(id);
        if (id && entry && entry.track === track && this.active) {
          this.tracks.delete(id);
          this.adapter.cancel(id);
          entry.stop();
          for (const candidate of participant.trackPublications.values()) {
            if (candidate.sid !== id) subscribe(candidate, participant.identity);
          }
        }
      });
      room.on(rtc.RoomEvent.TrackSubscriptionFailed, (_sid, participant) => {
        if (this.members.includes(participant.identity)) this.buffer.markGap('RTC_SUBSCRIPTION_FAILED');
      });
      room.on(rtc.RoomEvent.TrackMuted, (publication, participant) => {
        const index = this.members.indexOf(participant.identity);
        if (index >= 0 && this.active && publication.source === rtc.TrackSource.SOURCE_MICROPHONE) this.mutedSlots.add(index + 1);
      });
      room.on(rtc.RoomEvent.Reconnecting, () => this.buffer.markGap('RTC_RECONNECT'));
      room.on(rtc.RoomEvent.Disconnected, () => {
        if (!this.closing) {
          this.buffer.markGap('RTC_DISCONNECTED');
          for (const [id, entry] of this.tracks) {
            this.adapter.cancel(id);
            entry.stop();
          }
          this.tracks.clear();
        }
      });
      await room.connect(url, credential, { autoSubscribe: false, dynacast: false });
      if (this.closing) {
        await room.disconnect();
        return;
      }
      for (const participant of room.remoteParticipants.values()) {
        for (const publication of participant.trackPublications.values()) subscribe(publication, participant.identity);
      }
    } catch {
      this.buffer.markGap('RTC_CONNECTION_FAILED');
    }
  }

  // A manual end is timestamped before its database transaction commits. Keep
  // four 20 ms frames per speaker so a short notification lag can be resolved
  // on raw samples before recognition. Never edit ASR output or extend the end.
  private withEndBoundary(recognizer: Recognizer, coverage: Coverage): Recognizer {
    const tail: Uint8Array[] = [];
    let submitted = 0;
    const send = async (pcm: Uint8Array) => {
      await recognizer.write(pcm);
      submitted += pcm.byteLength;
    };
    return {
      diagnostics: recognizer.diagnostics?.bind(recognizer),
      write: async frame => {
        tail.push(frame.slice());
        if (tail.length > 4) await send(tail.shift()!);
      },
      close: async () => {
        for (const frame of tail) {
          const duration = this.deadlineMs - this.startedAt - (coverage.startMs ?? 0);
          const remaining = duration * PCM_BYTES_PER_MS - submitted;
          if (remaining <= 0) break;
          await send(frame.subarray(0, Math.min(remaining, frame.length)));
        }
        tail.length = 0;
        await recognizer.close();
      },
    };
  }

  private async *frames(reader: ReadableStreamDefaultReader<AudioFrame>, coverage: Coverage,
    first: Promise<TimedFrame | null>) {
    let initial = true;
    while (!this.closing) {
      const item = initial ? await first : await reader.read().then(frame => ({frame,receivedAt:Date.now()}), () => null);
      initial = false;
      if (!item) { this.buffer.markGap('RTC_READ_FAILED'); throw new Error('RTC frame read failed'); }
      const { value, done } = item.frame;
      const now = Date.now();
      if (done || this.closing) return;
      coverage.lastFrameAt = item.receivedAt;
      if (this.preparing || item.receivedAt <= this.startedAt) continue;
      if (now >= this.deadlineMs) {
        void this.finish(this.deadlineMs);
        return;
      }
      const pcm = value.data;
      const relative = now - this.startedAt;
      coverage.startMs ??= Math.max(0, Math.round(item.receivedAt - this.startedAt - pcm.byteLength / PCM_BYTES_PER_MS));
      const remaining = (this.deadlineMs - this.startedAt - coverage.startMs) * PCM_BYTES_PER_MS - coverage.bytes;
      const length = Math.min(remaining, pcm.byteLength);
      if (length <= 0) return;
      coverage.bytes += length;
      coverage.lastAcceptedAt = item.receivedAt;
      const pcmEnd = this.startedAt + coverage.startMs + coverage.bytes / PCM_BYTES_PER_MS;
      coverage.maxLagMs = Math.max(coverage.maxLagMs ?? 0, item.receivedAt - pcmEnd);
      if (Math.abs(coverage.startMs + coverage.bytes / PCM_BYTES_PER_MS - relative) > COVERAGE_TOLERANCE_MS) {
        this.buffer.markGap('PCM_CLOCK_GAP');
      }
      yield new Uint8Array(pcm.buffer, pcm.byteOffset, length);
    }
  }

  // A pause with no PCM compresses the recognizer's clock. When frames
  // arrived after the cutoff, withhold scoring if a final could straddle it.
  // Arrival jitter can cause a conservative denial. Never relabel the words.
  private checkEndClock() {
    const duration = this.deadlineMs - this.startedAt;
    for (const track of this.coverage.values()) {
      if (track.lastAcceptedAt !== undefined && track.lastAcceptedAt > this.deadlineMs &&
          track.lastFinalMs !== undefined && track.lastFinalMs <= duration &&
          track.lastFinalMs + (track.maxLagMs ?? 0) > duration) {
        this.buffer.markGap('PCM_CLOCK_GAP');
      }
    }
  }

  private finishing?: Promise<void>;
  private drainStartedAt?: number;
  private frozenAt?: number;
  finish(endedAt: number): Promise<void> {
    if (this.finishing) {
      if (endedAt >= this.deadlineMs) return this.finishing;
      this.deadlineMs = endedAt;
      this.schedulePurge();
      this.finishing = this.finishing.then(() => {
        this.checkEndClock();
        this.buffer.freeze(Math.max(0, endedAt - this.startedAt));
        this.frozenAt = Date.now();
      });
      return this.finishing;
    }
    this.closing = true;
    clearTimeout(this.deadline);
    this.deadlineMs = Math.min(endedAt, this.endsAt);
    this.schedulePurge();
    const duration = this.deadlineMs - this.startedAt;
    for (const id of this.members) {
      const track = this.coverage.get(id);
      if (track?.startMs === undefined) this.buffer.markGap('NO_AUDIO');
      else {
        if (track.startMs > COVERAGE_TOLERANCE_MS) this.buffer.markGap('START_COVERAGE_GAP');
        if (track.startMs + track.bytes / PCM_BYTES_PER_MS < duration - COVERAGE_TOLERANCE_MS) this.buffer.markGap('END_COVERAGE_GAP');
      }
    }
    this.drainStartedAt = Date.now();
    this.finishing = this.adapter.drain(Math.max(0, duration)).then(() => {
      this.checkEndClock();
      // Measure the actual freeze, independently of RTC disposal, polling and scoring.
      this.frozenAt = Date.now();
    }).finally(() => this.disconnect());
    return this.finishing;
  }

  private schedulePurge() {
    clearTimeout(this.expiry);
    this.expiry = setTimeout(() => {
      this.dispose();
      this.onExpiry();
    }, Math.max(0, this.deadlineMs + 300000 - Date.now()));
    this.expiry.unref();
  }

  diagnostics() {
    const asrDrainMs = this.frozenAt === undefined || this.drainStartedAt === undefined
      ? null : this.frozenAt - this.drainStartedAt;
    const endToFreezeMs = this.frozenAt === undefined ? null : this.frozenAt - this.deadlineMs;
    const withinSrsDrainLimit = endToFreezeMs === null ? null :
      endToFreezeMs >= 0 && endToFreezeMs <= SRS_DRAIN_LIMIT_MS;
    return {...this.buffer.diagnostics(), asrDrainMs, endToFreezeMs, withinSrsDrainLimit,
      transport:this.adapter.diagnostics(), mutedSlots:[...this.mutedSlots].sort(),
      audio:this.members.map((member,index) => {
        const coverage = this.coverage.get(member);
        return {slot:index+1,startMs:coverage?.startMs ?? null,pcmMs:(coverage?.bytes ?? 0)/PCM_BYTES_PER_MS};
      })};
  }

  dispose() {
    this.closing = true;
    clearTimeout(this.deadline);
    clearTimeout(this.expiry);
    this.adapter.stop();
    this.disconnect();
  }

  private disconnect() {
    for (const entry of this.tracks.values()) entry.stop();
    this.tracks.clear();
    const room = this.room;
    this.room = undefined;
    void room?.disconnect().catch(() => this.buffer.markGap('RTC_DISCONNECTED'));
  }
}
