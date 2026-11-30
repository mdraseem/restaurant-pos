-- Order adjustments are currently empty in the approved disposable target.
-- Replace the order-only reference with a composite order/branch reference so
-- PostgreSQL rejects an adjustment whose branch does not match its order.
ALTER TABLE "order_adjustments"
  DROP CONSTRAINT "order_adjustments_orderId_fkey";

ALTER TABLE "order_adjustments"
  ADD COLUMN "branchId" TEXT NOT NULL;

CREATE UNIQUE INDEX "orders_id_branchId_key"
  ON "orders"("id", "branchId");

CREATE INDEX "order_adjustments_branchId_createdAt_idx"
  ON "order_adjustments"("branchId", "createdAt");

ALTER TABLE "order_adjustments"
  ADD CONSTRAINT "order_adjustments_orderId_branchId_fkey"
    FOREIGN KEY ("orderId", "branchId")
    REFERENCES "orders"("id", "branchId")
    ON DELETE CASCADE
    ON UPDATE CASCADE;

ALTER TABLE "order_adjustments"
  ADD CONSTRAINT "order_adjustments_branchId_fkey"
    FOREIGN KEY ("branchId")
    REFERENCES "branches"("id")
    ON DELETE RESTRICT
    ON UPDATE CASCADE;
