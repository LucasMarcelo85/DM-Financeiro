ALTER TABLE "no_ai_marketing_campaigns"
  ADD COLUMN "message_variants" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "min_delay_ms" INTEGER NOT NULL DEFAULT 30000,
  ADD COLUMN "max_delay_ms" INTEGER NOT NULL DEFAULT 30000,
  ADD COLUMN "auto_suppress_failures" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN "lease_until" TIMESTAMP(3);

UPDATE "no_ai_marketing_campaigns"
SET "min_delay_ms" = "interval_ms",
    "max_delay_ms" = "interval_ms";

ALTER TABLE "no_ai_marketing_campaign_items"
  ADD COLUMN "message_variant" TEXT,
  ADD COLUMN "delay_after_ms" INTEGER NOT NULL DEFAULT 30000;

UPDATE "no_ai_marketing_campaign_items" AS item
SET "delay_after_ms" = campaign."interval_ms"
FROM "no_ai_marketing_campaigns" AS campaign
WHERE item."campaign_id" = campaign."id";

CREATE TABLE "no_ai_marketing_suppressions" (
  "id" SERIAL NOT NULL,
  "user_id" INTEGER NOT NULL,
  "scope_key" TEXT NOT NULL,
  "phone" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "no_ai_marketing_suppressions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "no_ai_marketing_suppressions_user_id_scope_key_phone_key"
  ON "no_ai_marketing_suppressions"("user_id", "scope_key", "phone");
CREATE INDEX "no_ai_marketing_suppressions_user_id_scope_key_idx"
  ON "no_ai_marketing_suppressions"("user_id", "scope_key");
ALTER TABLE "no_ai_marketing_suppressions"
  ADD CONSTRAINT "no_ai_marketing_suppressions_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
