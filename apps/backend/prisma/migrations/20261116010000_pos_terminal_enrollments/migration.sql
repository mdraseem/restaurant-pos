CREATE UNIQUE INDEX "pos_terminals_id_branchId_key" ON "pos_terminals"("id", "branchId");
CREATE TABLE "pos_terminal_enrollments" (
  "id" TEXT NOT NULL,
  "terminalId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "credentialHash" TEXT NOT NULL,
  "workstationLabel" TEXT,
  "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3),
  "lastUsedAt" TIMESTAMP(3),
  CONSTRAINT "pos_terminal_enrollments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "pos_terminal_enrollments_credentialHash_key" ON "pos_terminal_enrollments"("credentialHash");
CREATE INDEX "pos_terminal_enrollments_terminalId_revokedAt_idx" ON "pos_terminal_enrollments"("terminalId", "revokedAt");
CREATE INDEX "pos_terminal_enrollments_branchId_revokedAt_idx" ON "pos_terminal_enrollments"("branchId", "revokedAt");
ALTER TABLE "pos_terminal_enrollments" ADD CONSTRAINT "pos_terminal_enrollments_terminalId_branchId_fkey" FOREIGN KEY ("terminalId", "branchId") REFERENCES "pos_terminals"("id", "branchId") ON DELETE CASCADE ON UPDATE CASCADE;
