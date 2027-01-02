import type { EvaluationStatus, PrismaClient, SessionState } from "@prisma/client";
import { storedWebClaim } from "./public-evidence-contract.js";
import { storedClaim, unverifiableSource } from "./claim-evidence.js";
import { AppError } from "./security-errors.js";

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
  explanation: string | null;
  sources: Array<{ title: string; url: string; accessedAt: string }>;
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

// Verify all of a guarded row together, including the owner and verdict. Unguarded
// legacy metadata remains available only through the existing historical DTO.
function historyClaim(
  row: { participantId: string | null; claimParaphrase: string; verdict: string; rationale: string | null;
    sources: { title: string; url: string | null; accessedAt: Date | null; citationNote?: string|null }[] },
  participants: { id: string; userId: string }[], mode: string, sessionId:string,
) {
  const raw={
    participantId: participants.find(p => p.id === row.participantId)?.userId,
    claimParaphrase: row.claimParaphrase, verdict: row.verdict, explanation: row.rationale,
    sources: row.sources.map(s => ({ title:s.title, url:s.url, accessedAt:s.accessedAt?.toISOString() })),
  };
  return mode==='web'?storedWebClaim(raw,sessionId,row.sources.map(s=>s.citationNote)):storedClaim(raw,mode);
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
      evaluatedAt: session.evaluation.evaluatedAt?.toISOString() ?? null,
      summaryFeedback: session.evaluation.summaryFeedback,
      evidenceVerification: session.evaluation.guarded ? session.evaluation.evidenceMode : "legacy_unverified",
      participantResults: session.evaluation.participantResults.map((pr) => ({
        participantId: pr.participantId,
        subscore1: pr.subscore1,
        subscore2: pr.subscore2,
        subscore3: pr.subscore3,
        subscore4: pr.subscore4,
        totalScore: pr.totalScore,
        feedback: pr.feedback,
      })),
      claimChecks: session.evaluation.claimChecks.map((cc) => {
        if (session.evaluation?.guarded && !historyClaim(cc, session.participants, session.evaluation.evidenceMode,session.id))
          return { id:cc.id, participantId:cc.participantId, claimParaphrase:cc.claimParaphrase,
            verdict:"insufficient_evidence", rationale:unverifiableSource, sources:[] };
        return {
          id: cc.id,
          participantId: cc.participantId,
          claimParaphrase: cc.claimParaphrase,
          verdict: cc.verdict,
          rationale: cc.rationale,
          sources: cc.sources.map((s) => ({
            id: s.id,
            title: s.title,
            url: s.url,
            citationNote: session.evaluation?.evidenceMode==='web'?null:s.citationNote,
            accessedAt: s.accessedAt?.toISOString() ?? null,
          })),
        };
      }),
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
    // Archived, unguarded results have no verified retrieval lineage. Keep
    // their raw metadata in the legacy DTO, never promote it to a verified link.
    const claim = session.evaluation?.guarded
      ? historyClaim(cc, session.participants, session.evaluation.evidenceMode,session.id) : undefined;
    const sources = claim?.sources ?? [];
    return {
      claimId: cc.id,
      participantId: cc.participantId ?? "",
      text: cc.claimParaphrase,
      label: claim && claim.verdict !== "insufficient_evidence" ? claim.verdict : "insufficient",
      explanation: claim?.explanation ?? unverifiableSource,
      sources,
      source: sources[0] ?? null,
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
