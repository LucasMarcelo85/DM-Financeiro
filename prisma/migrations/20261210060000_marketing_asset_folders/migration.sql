ALTER TABLE "marketing_assets"
ADD COLUMN "folder_name" TEXT NOT NULL DEFAULT '';

CREATE INDEX "marketing_assets_user_id_store_id_folder_name_created_at_idx"
ON "marketing_assets"("user_id", "store_id", "folder_name", "created_at");
