-- On the Member 1 lineage its two tables already exist. Move them, including
-- indexes and FK dependencies, out of the way of the immutable Week 4 migration.
DO $$ BEGIN
  IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema = current_schema()
             AND table_name = 'evaluations' AND column_name = 'summaryFeedback') THEN
    CREATE SCHEMA room_history_stage;
    ALTER TABLE evaluations SET SCHEMA room_history_stage;
    ALTER TABLE participant_results SET SCHEMA room_history_stage;
  END IF;
END $$;
