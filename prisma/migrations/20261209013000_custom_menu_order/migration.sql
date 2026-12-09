ALTER TABLE "users"
ADD COLUMN "menu_order" JSONB NOT NULL DEFAULT '[]';

ALTER TABLE "store_users"
ADD COLUMN "menu_order" JSONB NOT NULL DEFAULT '[]';
