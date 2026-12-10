UPDATE "marketing_assets"
SET "in_library" = true
WHERE "in_library" = false;

DROP TABLE "marketing_image_jobs";

ALTER TABLE "marketing_assets"
  DROP COLUMN "in_library",
  DROP COLUMN "source",
  DROP COLUMN "prompt";
