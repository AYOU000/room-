import { describe, expect, it } from "vitest";
import request from "supertest";
import type { RequestHandler } from "express";
import type { PrismaClient } from "@prisma/client";
import { createApp } from "../src/app.js";
import {
  getFrontendSessionResultForUser,
  getSessionResultForUser,
  listFrontendHistoryForUser,
  listUserHistory,
  persistEvaluationTransaction,
} from "../src/evaluation-history.js";
import { AppError } from "../src/security-errors.js";

function createFakeDb() {
  const sessions = new Map<string, {
    id: string;
    topicSnapshot: string;
    durationSeconds: number;
    state: "WAITING" | "ACTIVE" | "FINISHING" | "ENDED" | "CANCELLED";
    evaluationStatus: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED" | "UNAVAILABLE";
    startedAt: Date | null;
    endedAt: Date | null;
    createdAt: Date;
    captureComplete?: boolean;
    participants: Array<{ id: string; userId: string; slot: number; displayName?: string }>;
  }>();

  const evaluations = new Map<string, {
    id: string;
    sessionId: string;
    status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED" | "UNAVAILABLE";
    rubricVersion: string;
    modelId: string;
    summaryFeedback: string | null;
    evaluatedAt: Date;
  }>();

  const participantResults: Array<{
    id: string;
    evaluationId: string;
    participantId: string;
    subscore1: number;
    subscore2: number;
    subscore3: number;
    subscore4: number;
    totalScore: number;
    feedback: string | null;
  }> = [];

  const claimChecks: Array<{
    id: string;
    evaluationId: string;
    participantId: string | null;
    claimParaphrase: string;
    verdict: string;
    rationale: string | null;
  }> = [];

  const claimSources: Array<{
    id: string;
    claimCheckId: string;
    title: string;
    url: string | null;
    citationNote: string | null;
  }> = [];

  const txClient = {
    debateSession: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const s = sessions.get(where.id);
        if (!s) return null;
        const ev = evaluations.get(s.id) ?? null;
        return {
          ...s,
          participants: s.participants.map((p) => ({ id: p.id })),
          evaluation: ev ? { id: ev.id } : null,
        };
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: { evaluationStatus?: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED" | "UNAVAILABLE" };
      }) => {
        const s = sessions.get(where.id);
        if (!s) throw new AppError(404, "NOT_FOUND");
        if (data.evaluationStatus) s.evaluationStatus = data.evaluationStatus;
        return s;
      },
    },
    evaluation: {
      create: async ({
        data,
      }: {
        data: {
          sessionId: string;
          status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED" | "UNAVAILABLE";
          rubricVersion: string;
          modelId: string;
          summaryFeedback: string | null;
        };
      }) => {
        const created = {
          id: crypto.randomUUID(),
          sessionId: data.sessionId,
          status: data.status,
          rubricVersion: data.rubricVersion,
          modelId: data.modelId,
          summaryFeedback: data.summaryFeedback,
          evaluatedAt: new Date("2026-12-06T14:30:00.000Z"),
        };
        evaluations.set(data.sessionId, created);
        return created;
      },
    },
    participantResult: {
      create: async ({
        data,
      }: {
        data: {
          evaluationId: string;
          participantId: string;
          subscore1: number;
          subscore2: number;
          subscore3: number;
          subscore4: number;
          totalScore: number;
          feedback: string | null;
        };
      }) => {
        const row = { id: crypto.randomUUID(), ...data };
        participantResults.push(row);
        return row;
      },
    },
    claimCheck: {
      create: async ({
        data,
      }: {
        data: {
          evaluationId: string;
          participantId: string | null;
          claimParaphrase: string;
          verdict: string;
          rationale: string | null;
        };
      }) => {
        const row = { id: crypto.randomUUID(), ...data };
        claimChecks.push(row);
        return row;
      },
    },
    claimSource: {
      create: async ({
        data,
      }: {
        data: {
          claimCheckId: string;
          title: string;
          url: string | null;
          citationNote: string | null;
        };
      }) => {
        const row = { id: crypto.randomUUID(), ...data };
        claimSources.push(row);
        return row;
      },
    },
  };

  const prisma = {
    $transaction: async <T>(fn: (tx: typeof txClient) => Promise<T>): Promise<T> => fn(txClient),
    debateSession: {
      count: async ({ where }: { where: { participants: { some: { userId: string } } } }) => {
        const uid = where.participants.some.userId;
        return [...sessions.values()].filter((s) => s.participants.some((p) => p.userId === uid)).length;
      },
      findMany: async ({
        where,
        skip,
        take,
      }: {
        where: { participants: { some: { userId: string } } };
        orderBy: { createdAt: "desc" };
        skip: number;
        take: number;
        select: unknown;
      }) => {
        const uid = where.participants.some.userId;
        const matched = [...sessions.values()]
          .filter((s) => s.participants.some((p) => p.userId === uid))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(skip, skip + take);
        return matched.map((s) => {
          const ev = evaluations.get(s.id) ?? null;
          return {
            id: s.id,
            topicSnapshot: s.topicSnapshot,
            state: s.state,
            evaluationStatus: s.evaluationStatus,
            startedAt: s.startedAt,
            endedAt: s.endedAt,
            durationSeconds: s.durationSeconds,
            createdAt: s.createdAt,
            captureComplete: s.captureComplete ?? true,
            _count: { participants: s.participants.length },
            participants: s.participants.map((p) => ({
              id: p.id,
              userId: p.userId,
              slot: p.slot,
              user: { displayName: p.displayName ?? null },
            })),
            evaluation: ev
              ? {
                  ...ev,
                  participantResults: participantResults.filter((pr) => pr.evaluationId === ev.id),
                }
              : null,
          };
        });
      },
      findUnique: async ({ where }: { where: { id: string } }) => {
        const s = sessions.get(where.id);
        if (!s) return null;
        const ev = evaluations.get(s.id) ?? null;
        return {
          ...s,
          captureComplete: s.captureComplete ?? true,
          participants: s.participants.map((p) => ({
            ...p,
            user: { displayName: p.displayName ?? null },
          })),
          evaluation: ev
            ? {
                ...ev,
                participantResults: participantResults.filter((pr) => pr.evaluationId === ev.id),
                claimChecks: claimChecks
                  .filter((cc) => cc.evaluationId === ev.id)
                  .map((cc) => ({
                    ...cc,
                    sources: claimSources.filter((src) => src.claimCheckId === cc.id),
                  })),
              }
            : null,
        };
      },
    },
  } as unknown as PrismaClient;

  return { sessions, evaluations, prisma };
}

function makeTestApp() {
  const authMiddleware: RequestHandler = (req, _res, next) => {
    const headerUser = req.header("x-test-user");
    if (!headerUser) return next(new AppError(401, "UNAUTHENTICATED"));
    req.res!.locals.authenticatedUserId = headerUser;
    next();
  };

  return createApp({
    authenticateUser: authMiddleware,
    roomService: {
      createRoom: async () => { throw new AppError(503, "SERVICE_UNAVAILABLE"); },
      joinRoom: async () => { throw new AppError(503, "SERVICE_UNAVAILABLE"); },
      updateRoom: async () => { throw new AppError(503, "SERVICE_UNAVAILABLE"); },
      setReady: async () => { throw new AppError(503, "SERVICE_UNAVAILABLE"); },
      startRoom: async () => { throw new AppError(503, "SERVICE_UNAVAILABLE"); },
      leaveRoom: async () => { throw new AppError(503, "SERVICE_UNAVAILABLE"); },
      finishSession: async () => { throw new AppError(503, "SERVICE_UNAVAILABLE"); },
      markAudioConnection: async () => { throw new AppError(503, "SERVICE_UNAVAILABLE"); },
    },
  });
}

describe("evaluation persistence, history, and session results", () => {
  it("persists evaluation, participant totals, claim checks, and sources in one transaction", async () => {
    const { sessions, prisma } = createFakeDb();
    const sessionId = crypto.randomUUID();
    const user1 = crypto.randomUUID();
    const user2 = crypto.randomUUID();
    const p1Id = crypto.randomUUID();
    const p2Id = crypto.randomUUID();

    sessions.set(sessionId, {
      id: sessionId,
      topicSnapshot: "Should debates have strict time limits?",
      durationSeconds: 300,
      state: "ENDED",
      evaluationStatus: "PENDING",
      startedAt: new Date("2026-12-06T14:00:00.000Z"),
      endedAt: new Date("2026-12-06T14:05:00.000Z"),
      createdAt: new Date("2026-12-06T13:59:00.000Z"),
      participants: [
        { id: p1Id, userId: user1, slot: 1 },
        { id: p2Id, userId: user2, slot: 2 },
      ],
    });

    const created = await persistEvaluationTransaction(prisma, {
      sessionId,
      status: "COMPLETED",
      rubricVersion: "v1.0",
      modelId: "evaluator-model",
      summaryFeedback: "Clear rebuttal structure and grounded claims.",
      participantResults: [
        { participantId: p1Id, subscore1: 20, subscore2: 22, subscore3: 19, subscore4: 21, feedback: "Strong opening." },
        { participantId: p2Id, subscore1: 18, subscore2: 20, subscore3: 21, subscore4: 17, feedback: "Good counter-examples." },
      ],
      claimChecks: [
        {
          participantId: p1Id,
          claimParaphrase: "Time caps keep arguments concise across rounds.",
          verdict: "SUPPORTED",
          rationale: "Consistent with structured format rules.",
          sources: [{ title: "Debate Format Notes", url: "https://example.invalid/notes", citationNote: "Section 2" }],
        },
      ],
    });

    expect(created.sessionId).toBe(sessionId);
    expect(created.status).toBe("COMPLETED");

    const resultView = await getSessionResultForUser(prisma, sessionId, user1);
    expect(resultView.status).toBe("COMPLETED");
    expect(resultView.result?.participantResults).toHaveLength(2);
    expect(resultView.result?.participantResults[0]?.totalScore).toBe(82);
    expect(resultView.result?.participantResults[1]?.totalScore).toBe(76);
    expect(resultView.result?.claimChecks[0]?.sources).toHaveLength(1);

    await expect(
      persistEvaluationTransaction(prisma, {
        sessionId,
        status: "COMPLETED",
        rubricVersion: "v1.0",
        modelId: "evaluator-model",
        participantResults: [],
        claimChecks: [],
      }),
    ).rejects.toMatchObject({ status: 409, code: "STATE_CONFLICT" });
  });


  it("maps completed evaluations to frontend history and results view models", async () => {
    const db = createFakeDb();
    const sessionId = crypto.randomUUID();
    const user1 = crypto.randomUUID();
    const user2 = crypto.randomUUID();
    const p1Id = crypto.randomUUID();
    const p2Id = crypto.randomUUID();

    db.sessions.set(sessionId, {
      id: sessionId,
      topicSnapshot: "Should debates have strict time limits?",
      durationSeconds: 300,
      state: "ENDED",
      evaluationStatus: "PENDING",
      startedAt: new Date("2026-12-06T14:00:00.000Z"),
      endedAt: new Date("2026-12-06T14:05:00.000Z"),
      createdAt: new Date("2026-12-06T13:59:00.000Z"),
      captureComplete: false,
      participants: [
        { id: p1Id, userId: user1, slot: 1, displayName: "Enima" },
        { id: p2Id, userId: user2, slot: 2, displayName: "OpponentBot" },
      ],
    });

    await persistEvaluationTransaction(db.prisma, {
      sessionId,
      status: "COMPLETED",
      rubricVersion: "v1.0",
      modelId: "evaluator-model",
      summaryFeedback: "Solid structure.",
      participantResults: [
        { participantId: p1Id, subscore1: 20, subscore2: 22, subscore3: 19, subscore4: 21, feedback: "Good." },
        { participantId: p2Id, subscore1: 18, subscore2: 20, subscore3: 21, subscore4: 17, feedback: "Fair." },
      ],
      claimChecks: [
        {
          participantId: p1Id,
          claimParaphrase: "Time caps improve focus.",
          verdict: "SUPPORTED",
          sources: [{ title: "Rulebook", url: "https://example.invalid/rules" }],
        },
      ],
    });

    const historyPage = await listFrontendHistoryForUser(db.prisma, user1, 1, 10);
    expect(historyPage.totalEntries).toBe(1);
    expect(historyPage.totalPages).toBe(1);
    expect(historyPage.entries[0]).toMatchObject({
      sessionId,
      topic: "Should debates have strict time limits?",
      durationMinutes: 5,
      opponentName: "OpponentBot",
      status: "completed",
      evaluation: "completed",
      scores: { you: 82, opponent: 76 },
    });

    const frontendResult = await getFrontendSessionResultForUser(db.prisma, sessionId, user1);
    expect(frontendResult.state).toBe("completed");
    if (frontendResult.state === "completed") {
      expect(frontendResult.incompleteCapture).toBe(true);
      expect(frontendResult.participants[0]).toMatchObject({
        participantId: p1Id,
        displayName: "Enima",
        isYou: true,
        total: 82,
      });
      expect(frontendResult.participants[0]?.subscores).toHaveLength(4);
      expect(frontendResult.claims[0]).toMatchObject({
        participantId: p1Id,
        text: "Time caps improve focus.",
        label: "supported",
        source: { title: "Rulebook", url: "https://example.invalid/rules" },
      });
    }
  });

  it("rejects duplicate participantIds in participantResults and non-completed result states return null", async () => {
    const { sessions, prisma } = createFakeDb();
    const sessionId = crypto.randomUUID();
    const user1 = crypto.randomUUID();
    const p1Id = crypto.randomUUID();

    sessions.set(sessionId, {
      id: sessionId,
      topicSnapshot: "Topic with duplicate participant check",
      durationSeconds: 120,
      state: "ENDED",
      evaluationStatus: "FAILED",
      startedAt: new Date("2026-12-06T12:00:00.000Z"),
      endedAt: new Date("2026-12-06T12:02:00.000Z"),
      createdAt: new Date("2026-12-06T11:58:00.000Z"),
      participants: [{ id: p1Id, userId: user1, slot: 1 }],
    });

    await expect(
      persistEvaluationTransaction(prisma, {
        sessionId,
        status: "COMPLETED",
        rubricVersion: "v1.0",
        modelId: "evaluator-model",
        participantResults: [
          { participantId: p1Id, subscore1: 10, subscore2: 10, subscore3: 10, subscore4: 10 },
          { participantId: p1Id, subscore1: 12, subscore2: 12, subscore3: 12, subscore4: 12 },
        ],
        claimChecks: [],
      }),
    ).rejects.toMatchObject({ status: 400, code: "INVALID_INPUT" });

    const failedView = await getSessionResultForUser(prisma, sessionId, user1);
    expect(failedView).toEqual({ sessionId, status: "FAILED", result: null });
  });

  it("enforces membership on session results, scopes history to member, and validates query params", async () => {
    const { sessions, prisma } = createFakeDb();
    const s1 = crypto.randomUUID();
    const s2 = crypto.randomUUID();
    const memberA = crypto.randomUUID();
    const memberB = crypto.randomUUID();
    const outsider = crypto.randomUUID();

    sessions.set(s1, {
      id: s1,
      topicSnapshot: "Topic Alpha",
      durationSeconds: 180,
      state: "ENDED",
      evaluationStatus: "PENDING",
      startedAt: new Date("2026-12-06T12:00:00.000Z"),
      endedAt: new Date("2026-12-06T12:03:00.000Z"),
      createdAt: new Date("2026-12-06T11:55:00.000Z"),
      participants: [{ id: crypto.randomUUID(), userId: memberA, slot: 1 }],
    });

    sessions.set(s2, {
      id: s2,
      topicSnapshot: "Topic Beta",
      durationSeconds: 240,
      state: "ENDED",
      evaluationStatus: "FAILED",
      startedAt: new Date("2026-12-06T13:00:00.000Z"),
      endedAt: new Date("2026-12-06T13:04:00.000Z"),
      createdAt: new Date("2026-12-06T12:55:00.000Z"),
      participants: [{ id: crypto.randomUUID(), userId: memberB, slot: 1 }],
    });

    const historyForA = await listUserHistory(prisma, memberA, 1, 10);
    expect(historyForA.total).toBe(1);
    expect(historyForA.items[0]?.sessionId).toBe(s1);

    const app = makeTestApp();
    const unauthRes = await request(app).get(`/api/sessions/${s1}/result`);
    expect(unauthRes.status).toBe(401);

    const badPageRes = await request(app)
      .get("/api/history?page=0")
      .set("x-test-user", memberA);
    expect(badPageRes.status).toBe(400);

    const pendingView = await getSessionResultForUser(prisma, s1, memberA);
    expect(pendingView).toEqual({ sessionId: s1, status: "PENDING", result: null });

    await expect(getSessionResultForUser(prisma, s1, outsider)).rejects.toMatchObject({
      status: 403,
      code: "FORBIDDEN",
    });
  });
});