CREATE TYPE "FinancialProfileIntentStatus" AS ENUM ('PREPARED', 'COMMITTED', 'REJECTED', 'CANCELLED');

ALTER TABLE "branches" ADD COLUMN "financialIntentGeneration" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "branches" ADD CONSTRAINT "branches_financial_intent_generation_nonnegative" CHECK ("financialIntentGeneration" >= 0);

CREATE UNIQUE INDEX "branches_id_restaurant_intent_key" ON "branches" ("id", "restaurantId");
CREATE UNIQUE INDEX "users_id_restaurant_intent_key" ON "users" ("id", "restaurantId");
CREATE UNIQUE INDEX "profile_id_branch_intent_key" ON "branch_tax_profile_versions" ("id", "branchId");

CREATE TABLE "financial_profile_creation_intents" (
  "branchId" TEXT NOT NULL,
  "restaurantId" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "initiatedByUserId" TEXT NOT NULL,
  "expectedRevision" INTEGER NOT NULL,
  "generation" INTEGER NOT NULL,
  "payloadVersion" INTEGER NOT NULL DEFAULT 1,
  "payload" JSONB,
  "payloadHash" TEXT NOT NULL,
  "status" "FinancialProfileIntentStatus" NOT NULL DEFAULT 'PREPARED',
  "resultProfileId" TEXT,
  "resolutionCode" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMP(3),
  CONSTRAINT "financial_profile_creation_intents_pkey" PRIMARY KEY ("branchId", "operationId"),
  CONSTRAINT "intent_revision_generation_valid" CHECK ("expectedRevision" >= 0 AND "generation" >= 0 AND "payloadVersion" > 0),
  CONSTRAINT "intent_operation_uuid_valid" CHECK ("operationId" ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  CONSTRAINT "intent_hash_valid" CHECK ("payloadHash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "intent_lifecycle_valid" CHECK (
    ("status" = 'PREPARED' AND "payload" IS NOT NULL AND "resultProfileId" IS NULL AND "resolvedAt" IS NULL AND "resolutionCode" IS NULL)
    OR ("status" = 'COMMITTED' AND "resultProfileId" IS NOT NULL AND "resolvedAt" IS NOT NULL AND "resolutionCode" IS NULL)
    OR ("status" IN ('REJECTED', 'CANCELLED') AND "resultProfileId" IS NULL AND "resolvedAt" IS NOT NULL AND "resolutionCode" IS NOT NULL)
  ),
  CONSTRAINT "intent_branch_fkey" FOREIGN KEY ("branchId") REFERENCES "branches" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "intent_user_fkey" FOREIGN KEY ("initiatedByUserId") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "intent_result_fkey" FOREIGN KEY ("resultProfileId") REFERENCES "branch_tax_profile_versions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "intent_branch_tenant_fkey" FOREIGN KEY ("branchId", "restaurantId") REFERENCES "branches" ("id", "restaurantId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "intent_user_tenant_fkey" FOREIGN KEY ("initiatedByUserId", "restaurantId") REFERENCES "users" ("id", "restaurantId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "intent_result_branch_fkey" FOREIGN KEY ("resultProfileId", "branchId") REFERENCES "branch_tax_profile_versions" ("id", "branchId") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "intent_one_prepared_per_branch" ON "financial_profile_creation_intents" ("branchId") WHERE "status" = 'PREPARED';
CREATE INDEX "financial_profile_creation_intents_initiator_status_idx" ON "financial_profile_creation_intents" ("initiatedByUserId", "status");
