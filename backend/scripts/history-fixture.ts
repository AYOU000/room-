// Reproduce historical Member 1 data for reader compatibility tests. The runtime
// writes exclusively through the consent- and deadline-checked evaluation store.
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AppError } from '../src/security-errors.js';

export const subscoreSchema = z.number().int().min(0).max(25);

export const persistEvaluationInputSchema = z.strictObject({
  sessionId: z.string().uuid(),
  status: z.enum(["PENDING", "PROCESSING", "COMPLETED", "FAILED", "UNAVAILABLE"]).default("COMPLETED"),
  rubricVersion: z.string().min(1).max(64),
  modelId: z.string().min(1).max(128),
  summaryFeedback: z.string().max(2000).nullable().optional(),
  participantResults: z.array(z.strictObject({
    participantId: z.string().uuid(),
    subscore1: subscoreSchema,
    subscore2: subscoreSchema,
    subscore3: subscoreSchema,
    subscore4: subscoreSchema,
    feedback: z.string().max(2000).nullable().optional(),
  })).max(2),
  claimChecks: z.array(z.strictObject({
    participantId: z.string().uuid().nullable().optional(),
    claimParaphrase: z.string().min(1).max(1000),
    verdict: z.string().min(1).max(64),
    rationale: z.string().max(1500).nullable().optional(),
    sources: z.array(z.strictObject({
      title: z.string().min(1).max(300),
      url: z.string().max(1000).nullable().optional(),
      citationNote: z.string().max(1000).nullable().optional(),
    })).max(10).default([]),
  })).max(50).default([]),
});

export type PersistEvaluationInput = z.infer<typeof persistEvaluationInputSchema>;

export async function persistEvaluationTransaction(
  prisma: PrismaClient,
  rawInput: PersistEvaluationInput,
) {
  const input = persistEvaluationInputSchema.parse(rawInput);

  return prisma.$transaction(async (tx) => {
    const session = await tx.debateSession.findUnique({
      where: { id: input.sessionId },
      include: { participants: { select: { id: true } }, evaluation: { select: { id: true } } },
    });
    if (!session) throw new AppError(404, "NOT_FOUND");
    if (session.evaluation) throw new AppError(409, "STATE_CONFLICT");

    const allowedParticipantIds = new Set(session.participants.map((p) => p.id));
    const seenResultParticipants = new Set<string>();
    for (const pr of input.participantResults) {
      if (!allowedParticipantIds.has(pr.participantId)) {
        throw new AppError(400, "INVALID_INPUT");
      }
      if (seenResultParticipants.has(pr.participantId)) {
        throw new AppError(400, "INVALID_INPUT");
      }
      seenResultParticipants.add(pr.participantId);
    }
    for (const cc of input.claimChecks) {
      if (cc.participantId && !allowedParticipantIds.has(cc.participantId)) {
        throw new AppError(400, "INVALID_INPUT");
      }
    }

    const evaluation = await tx.evaluation.create({
      data: {
        sessionId: input.sessionId,
        status: input.status,
        evaluatedAt: new Date(),
        rubricVersion: input.rubricVersion,
        modelId: input.modelId,
        summaryFeedback: input.summaryFeedback ?? null,
      },
    });

    for (const pr of input.participantResults) {
      const totalScore = pr.subscore1 + pr.subscore2 + pr.subscore3 + pr.subscore4;
      await tx.participantResult.create({
        data: {
          evaluationId: evaluation.id,
          participantId: pr.participantId,
          subscore1: pr.subscore1,
          subscore2: pr.subscore2,
          subscore3: pr.subscore3,
          subscore4: pr.subscore4,
          totalScore,
          feedback: pr.feedback ?? null,
        },
      });
    }

    for (const cc of input.claimChecks) {
      const createdClaim = await tx.claimCheck.create({
        data: {
          evaluationId: evaluation.id,
          participantId: cc.participantId ?? null,
          claimParaphrase: cc.claimParaphrase,
          verdict: cc.verdict,
          rationale: cc.rationale ?? null,
        },
      });
      for (const src of cc.sources) {
        await tx.claimSource.create({
          data: {
            claimCheckId: createdClaim.id,
            title: src.title,
            url: src.url ?? null,
            citationNote: src.citationNote ?? null,
          },
        });
      }
    }

    await tx.debateSession.update({
      where: { id: input.sessionId },
      data: { evaluationStatus: input.status },
    });

    return evaluation;
  });
}
