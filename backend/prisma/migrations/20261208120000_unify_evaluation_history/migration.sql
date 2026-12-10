BEGIN;
ALTER TABLE evaluations ALTER COLUMN "modelId" DROP NOT NULL,
  ALTER COLUMN "evaluatedAt" DROP NOT NULL, ALTER COLUMN "evaluatedAt" DROP DEFAULT,
  ADD COLUMN "failureCode" varchar(40),
  ADD COLUMN guarded boolean NOT NULL DEFAULT false,
  ADD COLUMN "evidenceMode" varchar(16) NOT NULL DEFAULT 'disabled';
ALTER TABLE evaluations ALTER COLUMN guarded SET DEFAULT true;
ALTER TABLE evaluations ADD CONSTRAINT valid_evaluation_state CHECK (NOT guarded OR
  (status = 'PROCESSING' AND "evaluatedAt" IS NULL AND "failureCode" IS NULL AND "modelId" IS NOT NULL)
  OR (status = 'COMPLETED' AND "evaluatedAt" IS NOT NULL AND "failureCode" IS NULL AND "modelId" IS NOT NULL)
  OR (status IN ('FAILED','UNAVAILABLE') AND "evaluatedAt" IS NOT NULL AND "failureCode" IS NOT NULL));
ALTER TABLE evaluations ADD CONSTRAINT valid_evidence_mode CHECK ("evidenceMode" IN ('disabled','offline','unavailable'));
ALTER TABLE claim_sources ADD COLUMN "accessedAt" timestamp(3);
-- Existing Member 1 feedback can be null or longer. Keep its bytes intact.
-- NOT VALID preserves legacy rows while enforcing the invariant on each new write.
ALTER TABLE participant_results ADD CONSTRAINT valid_scores CHECK (
  "totalScore" = "subscore1" + "subscore2" + "subscore3" + "subscore4"
  AND feedback IS NOT NULL AND length(feedback) BETWEEN 1 AND 160) NOT VALID;

INSERT INTO evaluations (id,"sessionId",status,"modelId","rubricVersion","evaluatedAt","failureCode")
SELECT id,"sessionId",status,"modelId","rubricVersion","evaluatedAt","failureCode"
FROM room_scoring_stage.evaluations;

-- A scalar lookup that cannot map exactly one session member fails the
-- transaction (NOT NULL/uniqueness), leaving the staged records intact.
INSERT INTO participant_results ("evaluationId","participantId","subscore1","subscore2","subscore3","subscore4","totalScore",feedback)
SELECT r."evaluationId", (SELECT p.id FROM debate_participants p
  WHERE p."sessionId" = e."sessionId" AND p."userId" = r."userId"),
  r."argumentQuality",r.reasoning,r.relevance,r.persuasiveness,r.total,r.feedback
FROM room_scoring_stage.participant_results r JOIN room_scoring_stage.evaluations e ON e.id = r."evaluationId";
DROP TABLE room_scoring_stage.participant_results;
DROP TABLE room_scoring_stage.evaluations;
DROP SCHEMA room_scoring_stage;
DO $$ BEGIN
  IF obj_description(to_regclass('public.room_history_sql_applied'),'pg_class') =
     '7af7b3a1ac21ac9e806223167a8a97a1a5db8943c560d17c92362b55f6209e9f' THEN
    DROP TABLE public.room_history_sql_applied;
  END IF;
END $$;
COMMIT;
