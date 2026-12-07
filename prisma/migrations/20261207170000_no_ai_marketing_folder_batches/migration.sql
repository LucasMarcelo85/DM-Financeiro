ALTER TABLE "no_ai_marketing_campaigns"
  ADD COLUMN "source_folder_id" INTEGER,
  ADD COLUMN "batch_group_id" TEXT,
  ADD COLUMN "batch_index" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "batch_count" INTEGER NOT NULL DEFAULT 1;
