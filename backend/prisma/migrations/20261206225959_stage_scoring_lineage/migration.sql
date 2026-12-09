BEGIN;
CREATE SCHEMA room_scoring_stage;
ALTER TABLE evaluations SET SCHEMA room_scoring_stage;
ALTER TABLE participant_results SET SCHEMA room_scoring_stage;
DO $$ BEGIN
  IF to_regnamespace('room_history_stage') IS NOT NULL THEN
    ALTER TABLE room_history_stage.evaluations SET SCHEMA public;
    ALTER TABLE room_history_stage.participant_results SET SCHEMA public;
    DROP SCHEMA room_history_stage;
  END IF;
END $$;
COMMIT;
