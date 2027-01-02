BEGIN;
CREATE TABLE "evidence_search_budgets" (
  "month" VARCHAR(7) PRIMARY KEY CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  "reserved" INTEGER NOT NULL DEFAULT 0 CHECK ("reserved" BETWEEN 0 AND 1333)
);
ALTER TABLE evaluations DROP CONSTRAINT valid_evidence_mode;
ALTER TABLE evaluations ADD CONSTRAINT valid_evidence_mode
  CHECK ("evidenceMode" IN ('disabled', 'offline', 'unavailable', 'live', 'web'));
COMMIT;
