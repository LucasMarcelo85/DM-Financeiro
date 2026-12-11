ALTER TABLE "marketing_publications"
ADD COLUMN "cover_asset_id" INTEGER;

CREATE INDEX "marketing_publications_cover_asset_id_idx"
ON "marketing_publications"("cover_asset_id");

ALTER TABLE "marketing_publications"
ADD CONSTRAINT "marketing_publications_cover_asset_id_fkey"
FOREIGN KEY ("cover_asset_id") REFERENCES "marketing_assets"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
