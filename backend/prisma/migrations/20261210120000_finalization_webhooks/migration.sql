ALTER TABLE debate_sessions ADD COLUMN "finalizationTriggeredAt" TIMESTAMP(3),
ADD COLUMN "finalizationAttempts" INTEGER NOT NULL DEFAULT 0;
CREATE TABLE media_webhook_events (
  id VARCHAR(128) NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT media_webhook_events_pkey PRIMARY KEY (id)
);
CREATE INDEX media_webhook_events_receivedAt_idx ON media_webhook_events("receivedAt");
