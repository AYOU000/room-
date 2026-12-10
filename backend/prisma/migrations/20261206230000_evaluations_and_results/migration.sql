CREATE TABLE "topics" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "title" VARCHAR(200) NOT NULL,
    "summary" VARCHAR(1000),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "topics_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "topics_title_key" ON "topics"("title");

CREATE TABLE "evaluations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "sessionId" UUID NOT NULL,
    "status" "EvaluationStatus" NOT NULL DEFAULT 'COMPLETED',
    "rubricVersion" VARCHAR(64) NOT NULL,
    "modelId" VARCHAR(128) NOT NULL,
    "summaryFeedback" VARCHAR(2000),
    "evaluatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "evaluations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "evaluations_sessionId_key" ON "evaluations"("sessionId");

CREATE TABLE "participant_results" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "evaluationId" UUID NOT NULL,
    "participantId" UUID NOT NULL,
    "subscore1" INTEGER NOT NULL,
    "subscore2" INTEGER NOT NULL,
    "subscore3" INTEGER NOT NULL,
    "subscore4" INTEGER NOT NULL,
    "totalScore" INTEGER NOT NULL,
    "feedback" VARCHAR(2000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "participant_results_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "participant_results_subscore1_range" CHECK ("subscore1" >= 0 AND "subscore1" <= 25),
    CONSTRAINT "participant_results_subscore2_range" CHECK ("subscore2" >= 0 AND "subscore2" <= 25),
    CONSTRAINT "participant_results_subscore3_range" CHECK ("subscore3" >= 0 AND "subscore3" <= 25),
    CONSTRAINT "participant_results_subscore4_range" CHECK ("subscore4" >= 0 AND "subscore4" <= 25)
);

CREATE UNIQUE INDEX "participant_results_evaluationId_participantId_key" ON "participant_results"("evaluationId", "participantId");

CREATE TABLE "claim_checks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "evaluationId" UUID NOT NULL,
    "participantId" UUID,
    "claimParaphrase" VARCHAR(1000) NOT NULL,
    "verdict" VARCHAR(64) NOT NULL,
    "rationale" VARCHAR(1500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "claim_checks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "claim_checks_evaluationId_idx" ON "claim_checks"("evaluationId");

CREATE TABLE "claim_sources" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "claimCheckId" UUID NOT NULL,
    "title" VARCHAR(300) NOT NULL,
    "url" VARCHAR(1000),
    "citationNote" VARCHAR(1000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "claim_sources_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "claim_sources_claimCheckId_idx" ON "claim_sources"("claimCheckId");

ALTER TABLE "evaluations" ADD CONSTRAINT "evaluations_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "debate_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "participant_results" ADD CONSTRAINT "participant_results_evaluationId_fkey" FOREIGN KEY ("evaluationId") REFERENCES "evaluations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "participant_results" ADD CONSTRAINT "participant_results_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "debate_participants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "claim_checks" ADD CONSTRAINT "claim_checks_evaluationId_fkey" FOREIGN KEY ("evaluationId") REFERENCES "evaluations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "claim_checks" ADD CONSTRAINT "claim_checks_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "debate_participants"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "claim_sources" ADD CONSTRAINT "claim_sources_claimCheckId_fkey" FOREIGN KEY ("claimCheckId") REFERENCES "claim_checks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
