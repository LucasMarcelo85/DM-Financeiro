CREATE TABLE "marketing_assets" (
  "id" SERIAL NOT NULL,
  "user_id" INTEGER NOT NULL,
  "store_id" INTEGER,
  "name" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "data" BYTEA NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'upload',
  "prompt" TEXT NOT NULL DEFAULT '',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "marketing_assets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "marketing_publications" (
  "id" SERIAL NOT NULL,
  "user_id" INTEGER NOT NULL,
  "store_id" INTEGER,
  "instagram_account_id" INTEGER,
  "type" TEXT NOT NULL,
  "caption" TEXT NOT NULL DEFAULT '',
  "location_id" TEXT,
  "alt_text" TEXT,
  "user_tags" JSONB NOT NULL DEFAULT '[]',
  "is_ai_generated" BOOLEAN NOT NULL DEFAULT false,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "scheduled_at" TIMESTAMP(3),
  "lease_until" TIMESTAMP(3),
  "container_id" TEXT,
  "instagram_media_id" TEXT,
  "permalink" TEXT NOT NULL DEFAULT '',
  "last_error" TEXT NOT NULL DEFAULT '',
  "published_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "marketing_publications_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "marketing_publication_media" (
  "id" SERIAL NOT NULL,
  "publication_id" INTEGER NOT NULL,
  "asset_id" INTEGER NOT NULL,
  "position" INTEGER NOT NULL,
  CONSTRAINT "marketing_publication_media_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "marketing_assets_user_id_store_id_created_at_idx" ON "marketing_assets"("user_id", "store_id", "created_at");
CREATE INDEX "marketing_publications_user_id_store_id_scheduled_at_status_idx" ON "marketing_publications"("user_id", "store_id", "scheduled_at", "status");
CREATE INDEX "marketing_publications_status_scheduled_at_lease_until_idx" ON "marketing_publications"("status", "scheduled_at", "lease_until");
CREATE UNIQUE INDEX "marketing_publication_media_publication_id_position_key" ON "marketing_publication_media"("publication_id", "position");
CREATE INDEX "marketing_publication_media_asset_id_idx" ON "marketing_publication_media"("asset_id");

ALTER TABLE "marketing_assets" ADD CONSTRAINT "marketing_assets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "marketing_assets" ADD CONSTRAINT "marketing_assets_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "marketing_publications" ADD CONSTRAINT "marketing_publications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "marketing_publications" ADD CONSTRAINT "marketing_publications_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "marketing_publications" ADD CONSTRAINT "marketing_publications_instagram_account_id_fkey" FOREIGN KEY ("instagram_account_id") REFERENCES "ai_instagram_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "marketing_publication_media" ADD CONSTRAINT "marketing_publication_media_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "marketing_publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "marketing_publication_media" ADD CONSTRAINT "marketing_publication_media_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "marketing_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

UPDATE "plan_settings"
SET "visible_tabs" = array_append("visible_tabs", 'marketing')
WHERE NOT ('marketing' = ANY("visible_tabs"));

UPDATE "trial_settings"
SET "visible_tabs" = array_append("visible_tabs", 'marketing')
WHERE NOT ('marketing' = ANY("visible_tabs"));
