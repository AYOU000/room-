import { PrismaClient, type Prisma } from '@prisma/client';
import { assessmentNotice, resultSchema, rubricVersion, type FailureCode, type Members, type ScoreRows } from './evaluation-contracts.js';
import { AppError } from './security-errors.js';

export const retentionMs = 300_000;
export type Claim = {
  sessionId: string; endedAt: Date; members: Members | null; captureComplete: boolean;
  modelId?: string; consentVersion?: string; unavailable?: FailureCode;
};
export interface EvaluationStore {
  claim(request: Claim): Promise<string | null>;
  finish(id: string, status: 'FAILED' | 'UNAVAILABLE', reason: FailureCode): Promise<void>;
  complete(id: string, rows: ScoreRows, signal: AbortSignal): Promise<void>;
}
export class PrismaEvaluationStore implements EvaluationStore {
  constructor(private readonly db: PrismaClient) {}

  claim(request: Claim) {
    return this.db.$transaction(async tx => {
      // The same row is locked for all status transitions, in the same order.
      await tx.$queryRaw`SELECT id FROM debate_sessions WHERE id = ${request.sessionId}::uuid FOR UPDATE`;
      const session = await tx.debateSession.findUnique({ where: { id: request.sessionId }, include: { participants: { orderBy: { slot: 'asc' } } } });
      if (!session || session.evaluationStatus !== 'PENDING' || !session.endedAt ||
          !['FINISHING','ENDED','CANCELLED'].includes(session.state) || +session.endedAt !== +request.endedAt) return null;
      let reason = request.unavailable;
      if (+session.endedAt + retentionMs <= Date.now()) reason = 'EXPIRED';
      else if (!reason && (session.state === 'CANCELLED' || session.participants.length !== 2 ||
        !session.participants.every((p,i) => p.userId === request.members?.[i]))) reason = 'INPUT_INELIGIBLE';
      else if (!reason && (!request.consentVersion || session.participants.some(p =>
        !p.consentAt || !p.isReady || p.consentVersion !== request.consentVersion))) reason = 'CONSENT_REQUIRED';
      const status = reason ? 'UNAVAILABLE' : 'PROCESSING';
      const evaluation = await tx.evaluation.create({ data: { sessionId: session.id, status, modelId: request.modelId,
        rubricVersion, failureCode: reason, evaluatedAt: reason ? new Date() : null } });
      await tx.debateSession.update({ where: { id: session.id }, data: { evaluationStatus: status, captureComplete: request.captureComplete } });
      return reason ? null : evaluation.id;
    });
  }

  private async lockProcessing(tx: Prisma.TransactionClient, id: string) {
    const [row] = await tx.$queryRaw<{ id: string; endedAt: Date }[]>`
      SELECT s.id, s."endedAt" FROM debate_sessions s JOIN evaluations e ON e."sessionId" = s.id
      WHERE e.id = ${id}::uuid AND s."evaluationStatus" = 'PROCESSING' AND e.status = 'PROCESSING'
      FOR UPDATE OF s`;
    return row;
  }
  async finish(id: string, status: 'FAILED' | 'UNAVAILABLE', reason: FailureCode) {
    await this.db.$transaction(async tx => {
      const session = await this.lockProcessing(tx, id);
      if (!session) return;
      await tx.evaluation.update({ where: { id }, data: { status, failureCode: reason, evaluatedAt: new Date() } });
      await tx.debateSession.update({ where: { id: session.id }, data: { evaluationStatus: status } });
    });
  }

  async complete(id: string, rows: ScoreRows, signal: AbortSignal) {
    await this.db.$transaction(async tx => {
      const session = await this.lockProcessing(tx, id);
      if (!session) return;
      signal.throwIfAborted();
      const members = await tx.sessionParticipant.findMany({ where: { sessionId: session.id }, select: { userId: true } });
      if (members.length !== 2 || rows.length !== 2 || !members.every(m => rows.some(r => r.userId === m.userId))) throw new Error('MEMBERSHIP_CHANGED');
      await tx.participantResult.createMany({ data: rows.map(row => ({ evaluationId: id, ...row })) });
      await tx.evaluation.update({ where: { id }, data: { status: 'COMPLETED', evaluatedAt: new Date() } });
      // Check the database clock after the writes. Throwing rolls back both scores and metadata.
      const count = await tx.$executeRaw`UPDATE debate_sessions SET "evaluationStatus" = 'COMPLETED'
        WHERE id = ${session.id}::uuid AND "evaluationStatus" = 'PROCESSING'
        AND "endedAt" + interval '5 minutes' > clock_timestamp() AT TIME ZONE 'UTC'`;
      if (count !== 1 || +session.endedAt + retentionMs <= Date.now()) throw new Error('EXPIRED');
      signal.throwIfAborted();
    });
  }

  // ROOM's existing RTC owner is single-instance. A restarted owner cannot reconstruct old input.
  async reconcile(boot?: Date) {
    const cutoff = new Date(Date.now() - retentionMs);
    const orphaned = await this.db.evaluation.findMany({ where: { status: 'PROCESSING', session: {
      endedAt: boot ? { lte: boot } : { lte: cutoff },
    } }, select: { id: true } });
    for (const row of orphaned) await this.finish(row.id, boot ? 'UNAVAILABLE' : 'FAILED', boot ? 'INPUT_LOST' : 'EXPIRED');
    if (boot) await this.db.debateSession.updateMany({ where: { state: { in: ['ACTIVE','FINISHING','ENDED','CANCELLED'] },
      evaluationStatus: 'PENDING', OR: [{ startedAt: { lt: boot } }, { endedAt: { lte: boot } }] },
      data: { evaluationStatus: 'UNAVAILABLE', captureComplete: false } });
  }

  async result(sessionId: string, userId: string) {
    const session = await this.db.$transaction(tx => tx.debateSession.findFirst({
      where: { id: sessionId, participants: { some: { userId } } },
      select: { evaluationStatus: true, evaluation: { include: { results: { orderBy: { userId: 'asc' } } } } },
    }), { isolationLevel: 'RepeatableRead' });
    if (!session) throw new AppError(404, 'NOT_FOUND');
    const evaluation = session.evaluation;
    return resultSchema.parse({
      sessionId, status: session.evaluationStatus.toLowerCase(), rubricVersion: evaluation?.rubricVersion ?? rubricVersion,
      modelId: evaluation?.modelId ?? null, evaluatedAt: evaluation?.evaluatedAt?.toISOString() ?? null,
      failureCode: evaluation?.failureCode ?? (session.evaluationStatus === 'UNAVAILABLE' ? 'INPUT_LOST' : null),
      participantResults: evaluation?.results.map(({ evaluationId: _, userId, ...fields }) => ({ participantId: userId, ...fields })) ?? [],
      assessmentNotice, evidenceVerification: 'disabled', claimChecks: [],
    });
  }
}
