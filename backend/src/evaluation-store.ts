import { PrismaClient, type Prisma } from '@prisma/client';
import { assessmentNotice, resultSchema, rubricVersion, type FailureCode, type Members, type ScoreRows } from './evaluation-contracts.js';
import { webClaimForWrite, signWebClaim, storedWebClaim } from './public-evidence-contract.js';
import { isExampleDomainSource } from './example-domain-evidence.js';
import { claimForWrite, storedClaim, unverifiableSource, noEvidence, type Evidence } from './claim-evidence.js';
import { AppError } from './security-errors.js';

export const retentionMs = 300_000;
export type Claim = {
  sessionId: string; endedAt: Date; members: Members | null; captureComplete: boolean;
  modelId?: string; consentVersion?: string; unavailable?: FailureCode;
};
export interface EvaluationStore {
  claim(request: Claim): Promise<string | null>;
  finish(id: string, status: 'FAILED' | 'UNAVAILABLE', reason: FailureCode): Promise<void>;
  complete(id: string, rows: ScoreRows, signal: AbortSignal, evidence?: Evidence): Promise<void>;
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
      else if (!reason && (!request.captureComplete || session.state === 'CANCELLED' || session.participants.length !== 2 ||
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

  async complete(id: string, rows: ScoreRows, signal: AbortSignal, evidence: Evidence = noEvidence) {
    await this.db.$transaction(async tx => {
      const session = await this.lockProcessing(tx, id);
      if (!session) return;
      signal.throwIfAborted();
      const members = await tx.sessionParticipant.findMany({ where: { sessionId: session.id }, select: { id: true, userId: true } });
      if (members.length !== 2 || rows.length !== 2 || !members.every(m => rows.some(r => r.userId === m.userId))) throw new Error('MEMBERSHIP_CHANGED');
      const participantId = (userId: string) => {
        const member = members.find(m => m.userId === userId);
        if (!member) throw new Error('MEMBERSHIP_CHANGED');
        return member.id;
      };
      await tx.participantResult.createMany({ data: rows.map(row => ({
        evaluationId: id, participantId: participantId(row.userId), subscore1: row.argumentQuality,
        subscore2: row.reasoning, subscore3: row.relevance, subscore4: row.persuasiveness,
        totalScore: row.total, feedback: row.feedback,
      })) });
      if (evidence.claims.length > 5 || (evidence.claims.length && !['live','offline','web'].includes(evidence.mode)) ||
          (evidence.mode !== 'web' && (evidence.mode === 'live') !== evidence.claims.some(c => c.sources.some(isExampleDomainSource)))) throw new Error('INVALID_CLAIMS');
      for (const input of evidence.claims) {
        const claim=evidence.mode==='web'?webClaimForWrite(input):claimForWrite(input);
        const proof=evidence.mode==='web'&&claim.sources.length?signWebClaim(webClaimForWrite(input),session.id,process.env.AUTH_JWT_SECRET??''):undefined;
        await tx.claimCheck.create({data:{evaluationId:id, participantId:participantId(claim.participantId),
          claimParaphrase:claim.claimParaphrase, verdict:claim.verdict, rationale:claim.explanation,
          sources:{create:claim.sources.map(source => ({...source, ...(proof?{citationNote:proof}:{}), accessedAt:new Date(source.accessedAt)}))}}});
      }
      await tx.evaluation.update({ where: { id }, data: { status: 'COMPLETED', evaluatedAt: new Date(), evidenceMode:evidence.mode } });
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
    if (boot) {
      const lost = { state: { in: ['ACTIVE','FINISHING','ENDED','CANCELLED'] },
        evaluationStatus: { in: ['PENDING','PROCESSING'] },
        OR: [{ startedAt: { lt: boot } }, { endedAt: { lte: boot } }],
      } satisfies Prisma.DebateSessionWhereInput;
      const sessions = await this.db.debateSession.findMany({ where: lost, select: { id: true } });
      for (const { id } of sessions) await this.db.$transaction(async tx => {
        const changed = await tx.debateSession.updateMany({ where: { ...lost, id },
          data: { evaluationStatus: 'UNAVAILABLE', captureComplete: false } });
        if (!changed.count) return;
        const terminal = { status: 'UNAVAILABLE' as const, evaluatedAt: new Date(), failureCode: 'INPUT_LOST' };
        await tx.evaluation.upsert({ where: { sessionId: id }, update: terminal,
          create: { sessionId: id, rubricVersion, ...terminal } });
      });
      return;
    }
    const orphaned = await this.db.evaluation.findMany({ where: { status: 'PROCESSING', session: {
      endedAt: { lte: new Date(Date.now() - retentionMs) },
    } }, select: { id: true } });
    for (const row of orphaned) await this.finish(row.id, 'FAILED', 'EXPIRED');
  }

  async result(sessionId: string, userId: string) {
    const session = await this.db.$transaction(tx => tx.debateSession.findFirst({
      where: { id: sessionId, participants: { some: { userId } } },
      select: { evaluationStatus: true, evaluation: { include: { participantResults: { include: { participant:true }, orderBy: { participantId: 'asc' } },
        claimChecks: { where:{participantId:{not:null}}, include:{participant:true,sources:true}, orderBy:{id:'asc'} } } } },
    }), { isolationLevel: 'RepeatableRead' });
    if (!session) throw new AppError(404, 'NOT_FOUND');
    const evaluation = session.evaluation;
    // Older results allow nullable feedback and incomplete score pairs. The
    // history view can render them faithfully without inventing guarded scores.
    if (evaluation && !evaluation.guarded) return resultSchema.parse({
      sessionId, status:'unavailable', rubricVersion, modelId:evaluation.modelId,
      evaluatedAt:evaluation.evaluatedAt?.toISOString() ?? null, assessmentNotice,
      failureCode:'HISTORICAL_RESULT', participantResults:[], claimChecks:[], evidenceVerification:'disabled',
    });
    return resultSchema.parse({
      sessionId, status: session.evaluationStatus.toLowerCase(), rubricVersion: evaluation?.rubricVersion ?? rubricVersion,
      modelId: evaluation?.modelId ?? null, evaluatedAt: evaluation?.evaluatedAt?.toISOString() ?? null,
      failureCode: evaluation?.failureCode ?? (session.evaluationStatus === 'UNAVAILABLE' ? 'INPUT_LOST' : null),
      participantResults: evaluation?.participantResults.map(row => ({participantId:row.participant.userId,
        argumentQuality:row.subscore1, reasoning:row.subscore2, relevance:row.subscore3, persuasiveness:row.subscore4,
        total:row.totalScore, feedback:row.feedback})) ?? [],
      assessmentNotice, evidenceVerification: evaluation?.evidenceMode ?? 'disabled',
      claimChecks: evaluation && ['offline','live','web'].includes(evaluation.evidenceMode) ? evaluation.claimChecks.map(c => {
        const participantId = c.participant!.userId;
        const raw={participantId, claimParaphrase:c.claimParaphrase, verdict:c.verdict, explanation:c.rationale,
          sources:c.sources.map(s => ({title:s.title,url:s.url,accessedAt:s.accessedAt?.toISOString()}))};
        return (evaluation.evidenceMode==='web'?storedWebClaim(raw,sessionId,c.sources.map(s=>s.citationNote)):
          storedClaim(raw,evaluation.evidenceMode)) ?? {
          participantId, claimParaphrase:c.claimParaphrase, verdict:'insufficient_evidence',
          explanation:unverifiableSource, sources:[],
        };
      }) : [],
    });
  }
}
