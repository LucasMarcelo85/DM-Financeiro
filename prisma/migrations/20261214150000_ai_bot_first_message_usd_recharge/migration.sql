ALTER TABLE "ai_conversations"
ADD COLUMN "bot_step" TEXT NOT NULL DEFAULT '',
ADD COLUMN "first_response_sent" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "ai_credit_top_ups"
ADD COLUMN "requested_usd_cents" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "ai_credit_transactions"
ADD COLUMN "channel" TEXT,
ADD COLUMN "contact_name" TEXT;
