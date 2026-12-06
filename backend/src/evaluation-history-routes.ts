import { Router, type RequestHandler } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./security-errors.js";
import { uuidSchema } from "./security-validation.js";
import { getSessionResultForUser, listUserHistory } from "./evaluation-history.js";

const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(20),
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
      const data = await listUserHistory(prisma, userId, parsed.data.page, parsed.data.pageSize);
      res.status(200).json(data);
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/sessions/:id/result", authenticate, async (req, res, next) => {
    try {
      const userId = res.locals.authenticatedUserId as string | undefined;
      if (!userId) throw new AppError(401, "UNAUTHENTICATED");
      const sessionId = uuidSchema.parse(req.params.id);
      const data = await getSessionResultForUser(prisma, sessionId, userId);
      res.status(200).json(data);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
