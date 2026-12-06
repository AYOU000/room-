import type { EvaluationStatus, PrismaClient, SessionState } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./security-errors.js";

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

export interface HistoryItemDto {
  sessionId: string;
  topicSnapshot: string;
  state: SessionState;
  evaluationStatus: EvaluationStatus;
  startedAt: string | null;
  endedAt: string | null;
  durationSeconds: number;
  participantCount: number;
}

export interface HistoryPageDto {
  items: HistoryItemDto[];
  page: number;
  pageSize: number;
  total: number;
}

export type FrontendHistoryStatus = "completed" | "cancelled" | "interrupted";
export type FrontendEvaluationState = "pending" | "processing" | "completed" | "failed" | "unavailable";
export type FrontendCriterion = "argument_quality" | "reasoning" | "relevance" | "persuasiveness";
export type FrontendClaimLabel = "supported" | "contradicted" | "mixed" | "insufficient";

export interface FrontendHistoryEntry {
  sessionId: string;
  topic: string;
  startedAt: string;
  durationMinutes: number;
  opponentName: string;
  status: FrontendHistoryStatus;
  evaluation: FrontendEvaluationState;
  scores?: { you: number; opponent: number };
}

export interface FrontendHistoryPage {
  page: number;
  pageSize: number;
  totalEntries: number;
  totalPages: number;
  entries: FrontendHistoryEntry[];
}

export interface FrontendParticipantResult {
  participantId: string;
  displayName: string;
  isYou: boolean;
  subscores: Array<{ criterion: FrontendCriterion; value: number | null }>;
  total: number | null;
  feedback: string | null;
}

export interface FrontendClaimCheck {
  claimId: string;
  participantId: string;
  text: string;
  label: FrontendClaimLabel;
  source: { title: string; url: string; accessedAt: string } | null;
}

export type FrontendSessionResult =
  | {
      state: "completed";
      sessionId: string;
      topic: string;
      startedAt: string;
      durationMinutes: number;
      participants: [FrontendParticipantResult, FrontendParticipantResult];
      claims: FrontendClaimCheck[];
      incompleteCapture: boolean;
    }
  | {
      state: "pending" | "processing" | "failed" | "unavailable";
      sessionId: string;
      topic: string;
      reason: string | null;
    };

function toLowerEvaluationState(status: EvaluationStatus): FrontendEvaluationState {
  switch (status) {
    case "PENDING":
      return "pending";
    case "PROCESSING":
      return "processing";
    case "COMPLETED":
      return "completed";
    case "FAILED":
      return "failed";
    case "UNAVAILABLE":
      return "unavailable";
  }
}

function toFrontendHistoryStatus(state: SessionState): FrontendHistoryStatus {
  if (state === "ENDED") return "completed";
  if (state === "CANCELLED") return "cancelled";
  return "interrupted";
}

function toClaimLabel(verdict: string): FrontendClaimLabel {
  const normalized = verdict.trim().toLowerCase();
  if (normalized === "supported" || normalized === "true" || normalized === "verified") {
    return "supported";
  }
  if (normalized === "contradicted" || normalized === "false" || normalized === "refuted") {
    return "contradicted";
  }
  if (normalized === "mixed" || normalized === "partially_supported" || normalized === "partial") {
    return "mixed";
  }
  return "insufficient";
}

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

export async function listUserHistory(
  prisma: PrismaClient,
  userId: string,
  page = 1,
  pageSize = 20,
): Promise<HistoryPageDto> {
  const safePage = Math.max(1, Math.floor(page));
  const safeSize = Math.min(100, Math.max(1, Math.floor(pageSize)));
  const where = {
    participants: { some: { userId } },
  };

  const [total, rows] = await Promise.all([
    prisma.debateSession.count({ where }),
    prisma.debateSession.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (safePage - 1) * safeSize,
      take: safeSize,
      select: {
        id: true,
        topicSnapshot: true,
        state: true,
        evaluationStatus: true,
        startedAt: true,
        endedAt: true,
        durationSeconds: true,
        _count: { select: { participants: true } },
      },
    }),
  ]);

  return {
    items: rows.map((r) => ({
      sessionId: r.id,
      topicSnapshot: r.topicSnapshot,
      state: r.state,
      evaluationStatus: r.evaluationStatus,
      startedAt: r.startedAt ? r.startedAt.toISOString() : null,
      endedAt: r.endedAt ? r.endedAt.toISOString() : null,
      durationSeconds: r.durationSeconds,
      participantCount: r._count.participants,
    })),
    page: safePage,
    pageSize: safeSize,
    total,
  };
}

export async function listFrontendHistoryForUser(
  prisma: PrismaClient,
  userId: string,
  page = 1,
  pageSize = 10,
): Promise<FrontendHistoryPage> {
  const safePage = Math.max(1, Math.floor(page));
  const safeSize = Math.min(100, Math.max(1, Math.floor(pageSize)));
  const where = {
    participants: { some: { userId } },
  };

  const [totalEntries, rows] = await Promise.all([
    prisma.debateSession.count({ where }),
    prisma.debateSession.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (safePage - 1) * safeSize,
      take: safeSize,
      select: {
        id: true,
        topicSnapshot: true,
        state: true,
        evaluationStatus: true,
        startedAt: true,
        createdAt: true,
        durationSeconds: true,
        participants: {
          select: {
            id: true,
            userId: true,
            user: { select: { displayName: true } },
          },
        },
        evaluation: {
          select: {
            participantResults: {
              select: { participantId: true, totalScore: true },
            },
          },
        },
      },
    }),
  ]);

  const entries: FrontendHistoryEntry[] = rows.map((row) => {
    const me = row.participants.find((p) => p.userId === userId);
    const opponent = row.participants.find((p) => p.userId !== userId);
    const evaluationState = toLowerEvaluationState(row.evaluationStatus);
    const entry: FrontendHistoryEntry = {
      sessionId: row.id,
      topic: row.topicSnapshot,
      startedAt: (row.startedAt ?? row.createdAt).toISOString(),
      durationMinutes: Math.max(1, Math.round(row.durationSeconds / 60)),
      opponentName: opponent?.user?.displayName?.trim() || "Opponent",
      status: toFrontendHistoryStatus(row.state),
      evaluation: evaluationState,
    };

    if (evaluationState === "completed" && row.evaluation && me && opponent) {
      const myResult = row.evaluation.participantResults.find((pr) => pr.participantId === me.id);
      const oppResult = row.evaluation.participantResults.find((pr) => pr.participantId === opponent.id);
      if (myResult && oppResult) {
        entry.scores = { you: myResult.totalScore, opponent: oppResult.totalScore };
      }
    }

    return entry;
  });

  return {
    page: safePage,
    pageSize: safeSize,
    totalEntries,
    totalPages: Math.max(1, Math.ceil(totalEntries / safeSize)),
    entries,
  };
}

export async function getSessionResultForUser(
  prisma: PrismaClient,
  sessionId: string,
  userId: string,
) {
  const session = await prisma.debateSession.findUnique({
    where: { id: sessionId },
    include: {
      participants: { select: { id: true, userId: true, slot: true } },
      evaluation: {
        include: {
          participantResults: true,
          claimChecks: { include: { sources: true } },
        },
      },
    },
  });

  if (!session) throw new AppError(404, "NOT_FOUND");
  const isMember = session.participants.some((p) => p.userId === userId);
  if (!isMember) throw new AppError(403, "FORBIDDEN");

  const status = session.evaluation?.status ?? session.evaluationStatus;
  if (!session.evaluation || status !== "COMPLETED") {
    return {
      sessionId: session.id,
      status,
      result: null,
    };
  }

  return {
    sessionId: session.id,
    status: session.evaluation.status,
    result: {
      rubricVersion: session.evaluation.rubricVersion,
      modelId: session.evaluation.modelId,
      evaluatedAt: session.evaluation.evaluatedAt.toISOString(),
      summaryFeedback: session.evaluation.summaryFeedback,
      participantResults: session.evaluation.participantResults.map((pr) => ({
        participantId: pr.participantId,
        subscore1: pr.subscore1,
        subscore2: pr.subscore2,
        subscore3: pr.subscore3,
        subscore4: pr.subscore4,
        totalScore: pr.totalScore,
        feedback: pr.feedback,
      })),
      claimChecks: session.evaluation.claimChecks.map((cc) => ({
        id: cc.id,
        participantId: cc.participantId,
        claimParaphrase: cc.claimParaphrase,
        verdict: cc.verdict,
        rationale: cc.rationale,
        sources: cc.sources.map((s) => ({
          id: s.id,
          title: s.title,
          url: s.url,
          citationNote: s.citationNote,
        })),
      })),
    },
  };
}

export async function getFrontendSessionResultForUser(
  prisma: PrismaClient,
  sessionId: string,
  userId: string,
): Promise<FrontendSessionResult> {
  const session = await prisma.debateSession.findUnique({
    where: { id: sessionId },
    include: {
      participants: {
        orderBy: { slot: "asc" },
        select: {
          id: true,
          userId: true,
          slot: true,
          user: { select: { displayName: true } },
        },
      },
      evaluation: {
        include: {
          participantResults: true,
          claimChecks: { include: { sources: true } },
        },
      },
    },
  });

  if (!session) throw new AppError(404, "NOT_FOUND");
  const isMember = session.participants.some((p) => p.userId === userId);
  if (!isMember) throw new AppError(403, "FORBIDDEN");

  const rawStatus = session.evaluation?.status ?? session.evaluationStatus;
  const state = toLowerEvaluationState(rawStatus);
  const topic = session.topicSnapshot;

  if (!session.evaluation || state !== "completed") {
    return {
      state: state === "completed" ? "unavailable" : state,
      sessionId: session.id,
      topic,
      reason: session.evaluation?.summaryFeedback ?? null,
    };
  }

  const orderedParticipants = session.participants.slice(0, 2);
  const firstPart = orderedParticipants[0];
  const secondPart = orderedParticipants[1];
  if (!firstPart || !secondPart) {
    return {
      state: "unavailable",
      sessionId: session.id,
      topic,
      reason: "Two participants are required to render comparative debate results.",
    };
  }

  const mapParticipant = (p: (typeof orderedParticipants)[number]): FrontendParticipantResult => {
    const pr = session.evaluation?.participantResults.find((item) => item.participantId === p.id);
    const hasAllScores = Boolean(pr);
    return {
      participantId: p.id,
      displayName: p.user?.displayName?.trim() || `Participant ${p.slot}`,
      isYou: p.userId === userId,
      subscores: [
        { criterion: "argument_quality", value: pr ? pr.subscore1 : null },
        { criterion: "reasoning", value: pr ? pr.subscore2 : null },
        { criterion: "relevance", value: pr ? pr.subscore3 : null },
        { criterion: "persuasiveness", value: pr ? pr.subscore4 : null },
      ],
      total: hasAllScores && pr ? pr.totalScore : null,
      feedback: pr?.feedback ?? null,
    };
  };

  const claims: FrontendClaimCheck[] = session.evaluation.claimChecks.map((cc) => {
    const firstSource = cc.sources[0];
    return {
      claimId: cc.id,
      participantId: cc.participantId ?? firstPart.id,
      text: cc.claimParaphrase,
      label: toClaimLabel(cc.verdict),
      source: firstSource
        ? {
            title: firstSource.title,
            url: firstSource.url ?? "",
            accessedAt: session.evaluation!.evaluatedAt.toISOString(),
          }
        : null,
    };
  });

  return {
    state: "completed",
    sessionId: session.id,
    topic,
    startedAt: (session.startedAt ?? session.createdAt).toISOString(),
    durationMinutes: Math.max(1, Math.round(session.durationSeconds / 60)),
    participants: [mapParticipant(firstPart), mapParticipant(secondPart)],
    claims,
    incompleteCapture: !session.captureComplete,
  };
}