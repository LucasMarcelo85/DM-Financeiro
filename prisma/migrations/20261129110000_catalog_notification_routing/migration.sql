ALTER TABLE "orders"
ADD COLUMN "notification_phone" TEXT,
ADD COLUMN "notification_target_captured" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "catalog_notification_cursors" (
  "id" SERIAL NOT NULL,
  "user_id" INTEGER NOT NULL,
  "scope_key" TEXT NOT NULL,
  "next_index" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "catalog_notification_cursors_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "catalog_notification_cursors_user_id_scope_key_key"
ON "catalog_notification_cursors"("user_id", "scope_key");

ALTER TABLE "catalog_notification_cursors"
ADD CONSTRAINT "catalog_notification_cursors_user_id_fkey"
FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
