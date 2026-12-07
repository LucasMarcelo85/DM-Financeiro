ALTER TABLE "no_ai_marketing_campaigns"
  ADD COLUMN "name" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "failure_action" TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN "schedule_days" TEXT NOT NULL DEFAULT '0,1,2,3,4,5,6',
  ADD COLUMN "schedule_start" TEXT NOT NULL DEFAULT '00:00',
  ADD COLUMN "schedule_end" TEXT NOT NULL DEFAULT '23:59';

UPDATE "no_ai_marketing_campaigns"
SET "failure_action" = 'block'
WHERE "auto_suppress_failures" = true;
