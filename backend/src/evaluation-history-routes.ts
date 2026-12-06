import { Router, type RequestHandler } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./security-errors.js";
import { uuidSchema } from "./security-validation.js";
import {
  getFrontendSessionResultForUser,
  getSessionResultForUser,
  listFrontendHistoryForUser,
  listUserHistory,
} from "./evaluation-history.js";

const positiveIntQuery = z.preprocess(
  (val) => (typeof val === "string" && val.trim() === "" ? Number.NaN : val),
  z.coerce.number().int().min(1).max(10_000),
);

const pageSizeQuery = z.preprocess(
  (val) => (typeof val === "string" && val.trim() === "" ? Number.NaN : val),
  z.coerce.number().int().min(1).max(100),
);

const paginationQuerySchema = z.object({
  page: positiveIntQuery.optional().default(1),
  pageSize: pageSizeQuery.optional().default(20),
  limit: pageSizeQuery.optional(),
  view: z.enum(["dto", "frontend"]).optional().default("dto"),
});

export function createEvaluationHistoryRouter(options: {
  prisma: PrismaClient;
  authenticate: RequestHandler;
}): Router {
  const router = Router();
  const { prisma, authenticate } = options;

  router.get("/api/history", authenticate, async (req, res, next) => {
    try {
      const userId = res.locals.authenticatedUserId as string | undefined;
      if (!userId) throw new AppError(401, "UNAUTHENTICATED");
      const parsed = paginationQuerySchema.safeParse(req.query);
      if (!parsed.success) throw new AppError(400, "INVALID_INPUT");
      const effectiveSize = parsed.data.limit ?? parsed.data.pageSize;
      if (parsed.data.view === "frontend") {
        const data = await listFrontendHistoryForUser(prisma, userId, parsed.data.page, effectiveSize);
        res.status(200).json(data);
        return;
      }
      const data = await listUserHistory(prisma, userId, parsed.data.page, effectiveSize);
      res.status(200).json(data);
    } catch (error) {
      next(error);
    }
  });

  const handleSessionResult: RequestHandler = async (req, res, next) => {
    try {
      const userId = res.locals.authenticatedUserId as string | undefined;
      if (!userId) throw new AppError(401, "UNAUTHENTICATED");
      const parsedId = uuidSchema.safeParse(req.params.id);
      if (!parsedId.success) throw new AppError(400, "INVALID_INPUT");
      const sessionId = parsedId.data;
      const view = req.query.view === "frontend" ? "frontend" : "dto";
      if (view === "frontend") {
        const data = await getFrontendSessionResultForUser(prisma, sessionId, userId);
        res.status(200).json(data);
        return;
      }
      const data = await getSessionResultForUser(prisma, sessionId, userId);
      res.status(200).json(data);
    } catch (error) {
      next(error);
    }
  };

  router.get("/api/sessions/:id/result", authenticate, handleSessionResult);
  router.get("/api/sessions/:id/results", authenticate, handleSessionResult);

  return router;
}