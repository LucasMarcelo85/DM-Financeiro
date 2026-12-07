ALTER TABLE "ai_agents"
ADD COLUMN "setup" JSONB NOT NULL DEFAULT '{}';

CREATE TABLE "ai_daily_report_runs" (
    "id" SERIAL NOT NULL,
    "agent_id" INTEGER NOT NULL,
    "report_date" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'processing',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "started_at" TIMESTAMP(3),
    "next_attempt_at" TIMESTAMP(3),
    "sent_at" TIMESTAMP(3),
    "last_error" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_daily_report_runs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ai_daily_report_runs_agent_id_report_date_key"
ON "ai_daily_report_runs"("agent_id", "report_date");

CREATE INDEX "ai_daily_report_runs_status_next_attempt_at_idx"
ON "ai_daily_report_runs"("status", "next_attempt_at");

ALTER TABLE "ai_daily_report_runs"
ADD CONSTRAINT "ai_daily_report_runs_agent_id_fkey"
FOREIGN KEY ("agent_id") REFERENCES "ai_agents"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
