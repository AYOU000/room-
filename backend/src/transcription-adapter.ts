import { TranscriptBuffer, type Segment } from './transcript-buffer.js';
import { ASR_DRAIN_TIMEOUT_MS, type CaptureGap } from './capture-diagnostics.js';

/** The RTC transport supplies authenticated publication metadata and cancels blocked reads. */
export interface AudioPublication {
  trackId: string;
  ownerIdentity: string;
  source: 'microphone' | 'other';
  frames: AsyncIterable<Uint8Array>;
  stopFrames?: () => void;
}
export interface Recognizer {
  write(frame: Uint8Array): Promise<void>;
  close(): Promise<void>;
  diagnostics?: () => { audioMs: number; lastFinalEndMs: number; lastLexicalEndMs?: number;
    lexicalFinals?: number; nonSpeechFinals?: number;
    closeRequested: boolean; summaryReceived: boolean; closeCode: number | null };
}
export type OpenRecognizer = (
  receive: (result: unknown) => void,
  signal: AbortSignal,
  onFailure: (reason?: CaptureGap) => void,
) => Promise<Recognizer>;

type Job = { owner: string; controller: AbortController; stopFrames?: () => void; done: Promise<void>;
  stage: 'opening' | 'reading' | 'writing' | 'closing'; recognizer?: Recognizer };

/** One PCM16 mono 16 kHz recognizer per authenticated microphone. */
export class TranscriptionAdapter {
  private readonly jobs = new Map<string, Job>();
  private phase: 'active' | 'draining' | 'stopped' = 'active';
  private drainTask?: Promise<void>;
  private timedOut: ReturnType<TranscriptionAdapter['pendingDiagnostics']> = [];

  constructor(private readonly buffer: TranscriptBuffer, private readonly open: OpenRecognizer,
    private readonly publish: (segment: Segment) => void, private readonly drainTimeoutMs = ASR_DRAIN_TIMEOUT_MS) {}

  consume(publication: AudioPublication, open = this.open): Promise<void> {
    if (this.phase !== 'active' || publication.source !== 'microphone') return Promise.resolve();
    if (this.jobs.has(publication.trackId)) return Promise.resolve();
    if (this.jobs.size >= 2 || [...this.jobs.values()].some(job => job.owner === publication.ownerIdentity)) {
      this.buffer.markGap('DUPLICATE_TRACK');
      return Promise.resolve();
    }
    const accept = this.buffer.bindTrack(publication.trackId, publication.ownerIdentity);
    if (!accept) return Promise.resolve();
    const controller = new AbortController();
    const job: Job = {owner:publication.ownerIdentity,controller,stopFrames:publication.stopFrames,
      done:Promise.resolve(),stage:'opening'};
    const done = Promise.resolve().then(async () => {
      const stopFrames = () => publication.stopFrames?.();
      const fail = (reason: CaptureGap = 'ASR_STREAM_FAILED') => {
        this.buffer.markGap(reason);
        controller.abort();
      };
      const signal = controller.signal;
      signal.addEventListener('abort', stopFrames, { once: true });
      try {
        signal.throwIfAborted();
        const recognizer = await open(result => {
          if (signal.aborted) return;
          const segment = accept(result);
          if (segment) this.publish(segment);
        }, signal, fail);
        job.recognizer = recognizer;
        job.stage = 'reading';
        for await (const frame of publication.frames) {
          if (signal.aborted || this.phase !== 'active') break;
          if (!(frame instanceof Uint8Array) || !frame.length || frame.length > 64000 || frame.length % 2 !== 0) {
            this.buffer.markGap('INVALID_PCM');
            throw new Error('Invalid PCM frame');
          }
          job.stage = 'writing';
          await recognizer.write(frame);
          job.stage = 'reading';
        }
        if (this.phase === 'active') this.buffer.markGap('PCM_STREAM_ENDED');
        if (!signal.aborted) {
          job.stage = 'closing';
          const deadline = setTimeout(() => { this.recordDrainTimeout(); fail('ASR_DRAIN_TIMEOUT'); }, this.drainTimeoutMs);
          try { await recognizer.close(); } finally { clearTimeout(deadline); }
        }
      } catch {
        if (!signal.aborted) this.buffer.markGap('ASR_STREAM_FAILED');
      } finally {
        controller.abort();
        if (this.jobs.get(publication.trackId)?.controller === controller) {
          this.jobs.delete(publication.trackId);
          this.buffer.unbindTrack(publication.trackId, this.phase !== 'active');
        }
      }
    });
    job.done = done;
    this.jobs.set(publication.trackId, job);
    return done;
  }

  cancel(trackId: string): void {
    const job = this.jobs.get(trackId);
    if (!job) return;
    this.jobs.delete(trackId);
    this.buffer.unbindTrack(trackId);
    job.controller.abort();
  }

  drain(endMs = this.buffer.durationMs): Promise<void> {
    if (this.drainTask) return this.drainTask;
    if (this.phase !== 'active') return Promise.resolve();
    this.phase = 'draining';
    for (const job of this.jobs.values()) job.stopFrames?.();
    let timeout: ReturnType<typeof setTimeout>;
    this.drainTask = Promise.race([
      Promise.all([...this.jobs.values()].map(job => job.done)),
      new Promise<void>(resolve => {
        timeout = setTimeout(() => {
          this.recordDrainTimeout();
          this.abortJobs();
          resolve();
        }, this.drainTimeoutMs);
        timeout.unref();
      }),
    ]).then(() => this.buffer.freeze(endMs)).finally(() => clearTimeout(timeout));
    return this.drainTask;
  }

  diagnostics() {
    return {
      phase: this.phase,
      pendingJobs: this.jobs.size,
      pending: this.pendingDiagnostics(),
      timedOut: this.timedOut,
    };
  }

  private pendingDiagnostics() {
    return [...this.jobs.values()].map(job => ({stage:job.stage, asr:job.recognizer?.diagnostics?.() ?? null}));
  }

  private recordDrainTimeout() {
    this.buffer.markGap('ASR_DRAIN_TIMEOUT');
    // Save before abort changes socket state or removes jobs. No speech or IDs.
    if (!this.timedOut.length) this.timedOut = this.pendingDiagnostics();
    for (const job of this.timedOut) {
      const reason: CaptureGap = job.stage === 'reading' ? 'RTC_STOP_TIMEOUT' :
        job.stage === 'opening' ? 'ASR_OPEN_TIMEOUT' : job.stage === 'writing' ? 'ASR_WRITE_TIMEOUT' :
        job.asr?.summaryReceived ? 'ASR_CLOSE_TIMEOUT' : 'ASR_SUMMARY_TIMEOUT';
      this.buffer.markGap(reason);
    }
  }

  private abortJobs() {
    for (const job of this.jobs.values()) job.controller.abort();
  }

  stop() {
    this.phase = 'stopped';
    this.abortJobs();
    this.buffer.purge();
  }
}
