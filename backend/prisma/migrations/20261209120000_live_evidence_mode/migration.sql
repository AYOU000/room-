BEGIN;
ALTER TABLE evaluations DROP CONSTRAINT valid_evidence_mode;
ALTER TABLE evaluations ADD CONSTRAINT valid_evidence_mode
  CHECK ("evidenceMode" IN ('disabled', 'offline', 'unavailable', 'live'));
COMMIT;
