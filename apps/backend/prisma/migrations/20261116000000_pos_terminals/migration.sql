CREATE TABLE "pos_terminals" (
  "id" TEXT NOT NULL,
  "identifier" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "displayName" TEXT NOT NULL,
  "defaultCashDrawerId" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "pos_terminals_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "pos_terminals_identifier_key" ON "pos_terminals"("identifier");
CREATE INDEX "pos_terminals_branchId_isActive_idx" ON "pos_terminals"("branchId", "isActive");
CREATE UNIQUE INDEX "cash_drawers_id_branchId_key" ON "cash_drawers"("id", "branchId");
ALTER TABLE "pos_terminals" ADD CONSTRAINT "pos_terminals_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_terminals" ADD CONSTRAINT "pos_terminals_defaultCashDrawerId_branchId_fkey" FOREIGN KEY ("defaultCashDrawerId", "branchId") REFERENCES "cash_drawers"("id", "branchId") ON DELETE RESTRICT ON UPDATE CASCADE;
