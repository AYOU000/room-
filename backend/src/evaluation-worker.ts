import { verifyOffline, noEvidence, exampleClaim, exampleVerification, type Evidence } from './claim-evidence.js';
import { scoreOutput, type FailureCode, type Members } from './evaluation-contracts.js';
import { InvalidOutput, TransientProviderError, type EvaluationProvider } from './evaluation-provider.js';
import { retentionMs, type Claim, type EvaluationStore } from './evaluation-store.js';

type Job = {
  sessionId: string; deadline: number; input: string | null; members: Members; id?: string;
  controller: AbortController; timer: NodeJS.Timeout; running: boolean; inFlight: boolean; attempted: boolean;
};
const requestMs = 60_000;
const concurrency = 2;
const capacity = concurrency + 8;

export class EvaluationWorker {
  private readonly jobs = new Map<string, Job>();
  private slots = 0;
  private stopped = false;
  constructor(private readonly store: EvaluationStore, private readonly provider?: EvaluationProvider,
    private readonly consentVersion?: string, private readonly evidenceProvider: boolean | ((signal: AbortSignal) => Promise<{title:string; url:string; accessedAt:string} | undefined>) = false,
    private readonly webEvidence?: (input:string,members:Members,signal:AbortSignal)=>Promise<Evidence>) {}

  /** Returns after the durable claim. The request and its retries run independently. */
  submit(request: Claim, input: string | null): Promise<void> {
    if (this.jobs.has(request.sessionId)) return Promise.resolve();
    const deadline = +request.endedAt + retentionMs;
    const unavailable: FailureCode | undefined = !request.captureComplete || !input || !request.members ? 'INPUT_INELIGIBLE' : !this.provider ? 'PROVIDER_DISABLED' :
      this.stopped ? 'INPUT_LOST' : deadline <= Date.now() ? 'EXPIRED' : this.jobs.size >= capacity ? 'QUEUE_FULL' : undefined;
    const claim = { ...request, modelId: this.provider?.modelId, consentVersion: this.consentVersion, unavailable };
    if (unavailable || !request.members) return this.store.claim(claim).then(() => {});
    const job: Job = { sessionId: request.sessionId, members: request.members, input, deadline, controller: new AbortController(),
      running: false, inFlight: false, attempted: false, timer: setTimeout(() => this.cancel(job, 'EXPIRED'), deadline - Date.now()) };
    job.timer.unref();
    this.jobs.set(job.sessionId, job);
    return this.claim(job, claim);
  }

  private async claim(job: Job, claim: Claim) {
    try {
      const id = await this.store.claim(claim);
      if (!id) { this.release(job); return; }
      job.id = id;
      if (job.controller.signal.aborted || Date.now() >= job.deadline) {
        await this.terminal(job, this.stopped ? 'INPUT_LOST' : 'EXPIRED');
      } else this.pump();
    } catch (error) { this.release(job); throw error; }
  }

  private release(job: Job) {
    job.input = null;
    clearTimeout(job.timer);
    if (this.jobs.get(job.sessionId) === job) this.jobs.delete(job.sessionId);
  }
  private cancel(job: Job, reason: FailureCode) {
    job.input = null;
    job.controller.abort(reason);
    if (job.id && !job.running) void this.terminal(job, reason).catch(() => {});
  }
  shutdown() {
    this.stopped = true;
    for (const job of this.jobs.values()) this.cancel(job, 'INPUT_LOST');
  }
  private async terminal(job: Job, reason: FailureCode) {
    this.release(job);
    if (job.id) await this.store.finish(job.id, reason === 'INPUT_LOST' || !job.attempted ? 'UNAVAILABLE' : 'FAILED', reason);
  }

  private pump() {
    if (this.stopped) return;
    for (const job of this.jobs.values()) {
      if (this.slots >= concurrency) break;
      if (!job.id || job.running || job.controller.signal.aborted) continue;
      job.running = true;
      this.slots++;
      void this.run(job).catch(() => {}).finally(() => {
        job.running = false;
        this.releaseSlotIfIdle(job);
      });
    }
  }
  // Hold one slot across retries and until even an aborted transport has settled.
  private releaseSlotIfIdle(job: Job) {
    if (job.running || job.inFlight) return;
    this.slots--;
    this.pump();
  }

  private async boundedRequest<T>(job: Job, request: (signal: AbortSignal) => Promise<T>) {
    if (Date.now() >= job.deadline) throw new Error('EXPIRED');
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, job.controller.signal]);
    const timeout = setTimeout(() => controller.abort('PROVIDER_TIMEOUT'), requestMs);
    let rejectAbort: (() => void) | undefined;
    const aborted = new Promise<never>((_, reject) => {
      rejectAbort = () => reject(new Error(String(signal.reason)));
      signal.addEventListener('abort', rejectAbort, { once: true });
    });
    const expires = Math.min(job.deadline, Date.now() + requestMs);
    try {
      signal.throwIfAborted();
      job.attempted = true;
      job.inFlight = true;
      // An uncooperative provider keeps its physical slot until settlement, even after a logical timeout.
      const call = Promise.resolve().then(() => {
        signal.throwIfAborted();
        return request(signal);
      }).finally(() => {
        job.inFlight = false;
        this.releaseSlotIfIdle(job);
      });
      const raw = await Promise.race([call, aborted]);
      if (Date.now() >= expires) throw new Error('PROVIDER_TIMEOUT');
      return raw;
    } catch (error) {
      if (error instanceof TransientProviderError && Date.now() >= expires) throw new Error('PROVIDER_TIMEOUT');
      throw error;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', rejectAbort!);
    }
  }
  private async attempt(job: Job) {
    if (!job.input) throw new Error('EXPIRED');
    const raw = await this.boundedRequest(job, signal => this.provider!.evaluate(job.input!, signal));
    try { return scoreOutput(raw, job.members); } catch { throw new InvalidOutput(); }
  }
  private async run(job: Job) {
    let reason: FailureCode = 'PROVIDER_ERROR';
    try {
      let rows;
      try { rows = await this.attempt(job); }
      catch (error) {
        if (!(error instanceof TransientProviderError) || job.controller.signal.aborted || job.deadline - Date.now() <= requestMs) throw error;
        rows = await this.attempt(job);
      }
      let evidence: Evidence = noEvidence;
      if (this.webEvidence && job.input) {
        try { evidence=await this.boundedRequest(job,signal=>this.webEvidence!(job.input!,job.members,signal)); }
        catch { evidence={mode:'unavailable',claims:[]}; }
      } else if (this.evidenceProvider && job.input) {
        try { evidence = verifyOffline(job.input, job.members); }
        catch { evidence = {mode:'unavailable',claims:[]}; }
      }
      job.input = null;
      if (!this.webEvidence && typeof this.evidenceProvider === 'function' && evidence.claims.some(c => c.claimParaphrase === exampleClaim)) {
        // The transport receives only a cancellation signal. The input was released above.
        try {
          const source = await this.boundedRequest(job, this.evidenceProvider);
          if (source) {
            const claims = evidence.claims.map(c => c.claimParaphrase === exampleClaim ? exampleVerification(c, source) : c);
            evidence = {mode:'live', claims};
          }
        } catch (error) {
          // A retrieved page without a matching passage is inconclusive, not an outage.
          if (!(error instanceof Error && error.message === 'SOURCE_PASSAGE_NOT_FOUND')) {
            evidence = { ...evidence, claims: evidence.claims.map(c => c.claimParaphrase === exampleClaim
              ? exampleVerification(c)
              : c) };
          }
        }
      }
      job.controller.signal.throwIfAborted();
      reason = 'STORAGE_ERROR';
      await this.store.complete(job.id!, rows, job.controller.signal, evidence);
      this.release(job);
    } catch (error) {
      if (job.controller.signal.aborted) reason = job.controller.signal.reason as FailureCode;
      else if (Date.now() >= job.deadline) reason = 'EXPIRED';
      else if (error instanceof InvalidOutput) reason = 'INVALID_OUTPUT';
      else if (error instanceof Error && error.message === 'PROVIDER_TIMEOUT') reason = 'PROVIDER_TIMEOUT';
      await this.terminal(job, reason);
    }
  }
}
