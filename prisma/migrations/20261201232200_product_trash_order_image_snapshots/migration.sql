ALTER TABLE "products" ADD COLUMN "deleted_at" TIMESTAMP(3);
ALTER TABLE "orders" ADD COLUMN "history_imported" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "products_user_id_store_id_deleted_at_idx"
ON "products"("user_id", "store_id", "deleted_at");

CREATE TABLE "order_image_snapshots" (
    "id" TEXT NOT NULL,
    "order_id" INTEGER NOT NULL,
    "mime" TEXT NOT NULL,
    "data" BYTEA NOT NULL,

    CONSTRAINT "order_image_snapshots_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "order_image_snapshots_order_id_idx"
ON "order_image_snapshots"("order_id");

ALTER TABLE "order_image_snapshots"
ADD CONSTRAINT "order_image_snapshots_order_id_fkey"
FOREIGN KEY ("order_id") REFERENCES "orders"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
