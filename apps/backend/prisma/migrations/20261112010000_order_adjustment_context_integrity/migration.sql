ALTER TABLE "order_adjustments"
  ADD COLUMN "financialContextId" TEXT,
  ADD COLUMN "payloadHash" TEXT NOT NULL;

CREATE UNIQUE INDEX "order_financial_contexts_id_orderId_key"
  ON "order_financial_contexts"("id", "orderId");

CREATE INDEX "order_adjustments_financialContextId_idx"
  ON "order_adjustments"("financialContextId");

ALTER TABLE "order_adjustments"
  ADD CONSTRAINT "order_adjustments_financialContextId_orderId_fkey"
    FOREIGN KEY ("financialContextId", "orderId")
    REFERENCES "order_financial_contexts"("id", "orderId")
    ON DELETE RESTRICT
    ON UPDATE CASCADE;
