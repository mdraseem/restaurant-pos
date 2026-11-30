-- Drawer-scoped cash reconciliation. This is additive: existing payments and
-- refunds remain valid with a NULL cashShiftId until future operational use.
CREATE TYPE "CashShiftStatus" AS ENUM ('OPEN', 'CLOSED');
CREATE TYPE "CashMovementType" AS ENUM ('PAID_IN', 'PAID_OUT', 'CASH_DROP');

CREATE TABLE "cash_drawers" (
  "id" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "terminalLabel" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "cash_drawers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "cash_shifts" (
  "id" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "drawerId" TEXT NOT NULL,
  "status" "CashShiftStatus" NOT NULL DEFAULT 'OPEN',
  "openingFloat" DECIMAL(12,2) NOT NULL,
  "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "openedById" TEXT NOT NULL,
  "closedAt" TIMESTAMP(3),
  "closedById" TEXT,
  "countedCash" DECIMAL(12,2),
  "expectedCash" DECIMAL(12,2),
  "variance" DECIMAL(12,2),
  "closingSnapshot" JSONB,
  CONSTRAINT "cash_shifts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "cash_movements" (
  "id" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "cashShiftId" TEXT NOT NULL,
  "type" "CashMovementType" NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "reason" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "cash_movements_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "payments" ADD COLUMN "cashShiftId" TEXT;
ALTER TABLE "refunds" ADD COLUMN "cashShiftId" TEXT;

CREATE UNIQUE INDEX "cash_drawers_branchId_name_key" ON "cash_drawers"("branchId", "name");
CREATE INDEX "cash_drawers_branchId_isActive_idx" ON "cash_drawers"("branchId", "isActive");
CREATE INDEX "cash_shifts_branchId_status_idx" ON "cash_shifts"("branchId", "status");
CREATE INDEX "cash_shifts_drawerId_status_idx" ON "cash_shifts"("drawerId", "status");
CREATE UNIQUE INDEX "cash_shifts_one_open_per_drawer" ON "cash_shifts"("drawerId") WHERE "status" = 'OPEN';
CREATE UNIQUE INDEX "cash_movements_cashShiftId_requestId_key" ON "cash_movements"("cashShiftId", "requestId");
CREATE INDEX "cash_movements_branchId_createdAt_idx" ON "cash_movements"("branchId", "createdAt");
CREATE INDEX "cash_movements_cashShiftId_createdAt_idx" ON "cash_movements"("cashShiftId", "createdAt");
CREATE INDEX "payments_cashShiftId_idx" ON "payments"("cashShiftId");
CREATE INDEX "refunds_cashShiftId_idx" ON "refunds"("cashShiftId");

ALTER TABLE "cash_drawers" ADD CONSTRAINT "cash_drawers_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_drawerId_fkey" FOREIGN KEY ("drawerId") REFERENCES "cash_drawers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_cashShiftId_fkey" FOREIGN KEY ("cashShiftId") REFERENCES "cash_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payments" ADD CONSTRAINT "payments_cashShiftId_fkey" FOREIGN KEY ("cashShiftId") REFERENCES "cash_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_cashShiftId_fkey" FOREIGN KEY ("cashShiftId") REFERENCES "cash_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION prevent_closed_cash_shift_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD."status" = 'CLOSED' THEN
    RAISE EXCEPTION 'issued cash shift is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "cash_shifts_immutable_when_closed"
BEFORE UPDATE OR DELETE ON "cash_shifts"
FOR EACH ROW EXECUTE FUNCTION prevent_closed_cash_shift_mutation();

CREATE OR REPLACE FUNCTION prevent_closed_cash_movement_mutation()
RETURNS TRIGGER AS $$
DECLARE shift_status "CashShiftStatus";
BEGIN
  SELECT "status" INTO shift_status FROM "cash_shifts" WHERE "id" = OLD."cashShiftId";
  IF shift_status = 'CLOSED' THEN
    RAISE EXCEPTION 'cash movement on a closed shift is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "cash_movements_immutable_when_shift_closed"
BEFORE UPDATE OR DELETE ON "cash_movements"
FOR EACH ROW EXECUTE FUNCTION prevent_closed_cash_movement_mutation();
