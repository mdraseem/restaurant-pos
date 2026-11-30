ALTER TABLE "branches"
  ADD COLUMN "financialProfileRevision" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "branch_tax_profile_versions"
  ADD COLUMN "createOperationId" TEXT,
  ADD COLUMN "createPayloadHash" TEXT;

CREATE UNIQUE INDEX "branch_tax_profile_versions_branchId_createOperationId_key"
  ON "branch_tax_profile_versions" ("branchId", "createOperationId");
