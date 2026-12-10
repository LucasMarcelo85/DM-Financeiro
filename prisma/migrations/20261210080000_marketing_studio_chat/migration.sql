ALTER TABLE "marketing_assets"
ADD COLUMN "in_library" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "marketing_image_jobs"
ADD COLUMN "history" JSONB NOT NULL DEFAULT '[]';
