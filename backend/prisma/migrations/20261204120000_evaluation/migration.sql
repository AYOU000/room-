-- CreateTable
CREATE TABLE "evaluations" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "modelId" VARCHAR(128),
    "rubricVersion" VARCHAR(48) NOT NULL,
    "status" "EvaluationStatus" NOT NULL,
    "evaluatedAt" TIMESTAMP(3),
    "failureCode" VARCHAR(40),

    CONSTRAINT "evaluations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "participant_results" (
    "evaluationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "argumentQuality" SMALLINT NOT NULL,
    "reasoning" SMALLINT NOT NULL,
    "relevance" SMALLINT NOT NULL,
    "persuasiveness" SMALLINT NOT NULL,
    "total" SMALLINT NOT NULL,
    "feedback" VARCHAR(160) NOT NULL,

    CONSTRAINT "participant_results_pkey" PRIMARY KEY ("evaluationId","userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "evaluations_sessionId_key" ON "evaluations"("sessionId");

-- AddForeignKey
ALTER TABLE "evaluations" ADD CONSTRAINT "evaluations_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "debate_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_results" ADD CONSTRAINT "participant_results_evaluationId_fkey" FOREIGN KEY ("evaluationId") REFERENCES "evaluations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participant_results" ADD CONSTRAINT "participant_results_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "participant_results" ADD CONSTRAINT "valid_scores" CHECK (
  "argumentQuality" BETWEEN 0 AND 25 AND reasoning BETWEEN 0 AND 25
  AND relevance BETWEEN 0 AND 25 AND persuasiveness BETWEEN 0 AND 25
  AND total = "argumentQuality" + reasoning + relevance + persuasiveness
  AND length(feedback) BETWEEN 1 AND 160
);
ALTER TABLE "evaluations" ADD CONSTRAINT "valid_evaluation_state" CHECK (
  (status = 'PROCESSING' AND "evaluatedAt" IS NULL AND "failureCode" IS NULL AND "modelId" IS NOT NULL)
  OR (status = 'COMPLETED' AND "evaluatedAt" IS NOT NULL AND "failureCode" IS NULL AND "modelId" IS NOT NULL)
  OR (status IN ('FAILED','UNAVAILABLE') AND "evaluatedAt" IS NOT NULL AND "failureCode" IS NOT NULL)
);
