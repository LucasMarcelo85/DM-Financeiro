CREATE TABLE "marketing_image_jobs" (
  "id" TEXT NOT NULL,
  "user_id" INTEGER NOT NULL,
  "store_id" INTEGER,
  "prompt" TEXT NOT NULL DEFAULT '',
  "source_asset_id" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "result_asset_ids" JSONB NOT NULL DEFAULT '[]',
  "failures" JSONB NOT NULL DEFAULT '[]',
  "error_message" TEXT NOT NULL DEFAULT '',
  "error_code" TEXT NOT NULL DEFAULT '',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "marketing_image_jobs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "marketing_image_jobs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "marketing_image_jobs_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "marketing_image_jobs_user_id_store_id_created_at_idx"
ON "marketing_image_jobs"("user_id", "store_id", "created_at");

CREATE INDEX "marketing_image_jobs_status_created_at_idx"
ON "marketing_image_jobs"("status", "created_at");
