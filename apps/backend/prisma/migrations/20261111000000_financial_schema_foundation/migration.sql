-- Additive financial persistence foundation only.
--
-- This migration deliberately does not backfill financial snapshots, alter
-- historical amounts, activate invoice issuance, enable AU_GST, or change
-- receipts/payment behaviour. It creates no rows and contains no DROP,
-- DELETE, UPDATE, TRUNCATE, or ALTER ... DROP statement.

CREATE TYPE "TaxProfileRegime" AS ENUM ('AU_GST', 'INDIA_GST', 'US_SALES_TAX', 'EU_VAT', 'ES_IVA', 'CUSTOM');
CREATE TYPE "FiscalIssuancePolicy" AS ENUM ('ON_SUPPLY', 'ON_FINAL_SETTLEMENT', 'MANUAL_AUTHORIZED');
CREATE TYPE "OrderAdjustmentScope" AS ENUM ('LINE', 'ORDER');
CREATE TYPE "OrderAdjustmentType" AS ENUM ('DISCOUNT');
CREATE TYPE "OrderAdjustmentStatus" AS ENUM ('ACTIVE', 'VOIDED');
CREATE TYPE "FiscalDocumentKind" AS ENUM ('PRIMARY_SALE', 'CREDIT_NOTE', 'CORRECTION', 'REISSUE', 'PAYMENT_ACKNOWLEDGEMENT');
CREATE TYPE "FiscalDocumentStatus" AS ENUM ('DRAFT', 'ISSUED', 'VOIDED');

ALTER TABLE "refunds" ADD COLUMN "clientRequestId" TEXT;

CREATE TABLE "branch_tax_profile_versions" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "country" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "taxRegime" "TaxProfileRegime" NOT NULL,
    "taxMode" "TaxMode" NOT NULL,
    "taxRegistered" BOOLEAN NOT NULL DEFAULT false,
    "taxIdentifierType" TEXT,
    "taxIdentifier" TEXT,
    "supplierLegalName" TEXT,
    "supplierTradingName" TEXT,
    "standardTaxRate" DECIMAL(5,2),
    "issuancePolicy" "FiscalIssuancePolicy" NOT NULL,
    "cashRoundingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "cashRoundingIncrement" DECIMAL(5,2),
    "effectiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retiredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "branch_tax_profile_versions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "order_financial_contexts" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "taxProfileVersionId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "taxRegime" "TaxProfileRegime" NOT NULL,
    "taxMode" "TaxMode" NOT NULL,
    "profileSnapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_financial_contexts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "order_adjustments" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "scope" "OrderAdjustmentScope" NOT NULL,
    "type" "OrderAdjustmentType" NOT NULL,
    "status" "OrderAdjustmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "targetOrderItemId" TEXT,
    "eligibleOrderItemIds" JSONB,
    "requestedAmount" DECIMAL(12,2),
    "percentage" DECIMAL(7,4),
    "effectiveAmount" DECIMAL(12,2),
    "allocationSnapshot" JSONB,
    "reason" TEXT,
    "requestId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,

    CONSTRAINT "order_adjustments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "fiscal_documents" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "taxProfileVersionId" TEXT NOT NULL,
    "kind" "FiscalDocumentKind" NOT NULL,
    "status" "FiscalDocumentStatus" NOT NULL DEFAULT 'DRAFT',
    "documentSeries" TEXT,
    "documentNumber" TEXT,
    "issueRequestId" TEXT,
    "parentDocumentId" TEXT,
    "refundId" TEXT,
    "currency" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "taxRegime" "TaxProfileRegime" NOT NULL,
    "subtotalAmount" DECIMAL(12,2) NOT NULL,
    "discountAmount" DECIMAL(12,2) NOT NULL,
    "taxAmount" DECIMAL(12,2) NOT NULL,
    "totalAmount" DECIMAL(12,2) NOT NULL,
    "headerSnapshot" JSONB NOT NULL,
    "paymentSnapshot" JSONB,
    "issuedAt" TIMESTAMP(3),
    "voidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fiscal_documents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "fiscal_document_lines" (
    "id" TEXT NOT NULL,
    "fiscalDocumentId" TEXT NOT NULL,
    "lineNumber" INTEGER NOT NULL,
    "sourceOrderItemId" TEXT,
    "nameSnapshot" TEXT NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unitPrice" DECIMAL(12,2) NOT NULL,
    "taxTreatment" TEXT NOT NULL,
    "taxRate" DECIMAL(5,2) NOT NULL,
    "netAmount" DECIMAL(12,2) NOT NULL,
    "taxAmount" DECIMAL(12,2) NOT NULL,
    "grossAmount" DECIMAL(12,2) NOT NULL,
    "adjustmentSnapshot" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fiscal_document_lines_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "branch_tax_profile_versions_branchId_version_key"
    ON "branch_tax_profile_versions"("branchId", "version");
CREATE INDEX "branch_tax_profile_versions_branchId_effectiveAt_idx"
    ON "branch_tax_profile_versions"("branchId", "effectiveAt");
CREATE UNIQUE INDEX "branch_tax_profile_versions_one_active_key"
    ON "branch_tax_profile_versions"("branchId")
    WHERE "retiredAt" IS NULL;

CREATE UNIQUE INDEX "order_financial_contexts_orderId_key"
    ON "order_financial_contexts"("orderId");
CREATE INDEX "order_financial_contexts_taxProfileVersionId_idx"
    ON "order_financial_contexts"("taxProfileVersionId");

CREATE UNIQUE INDEX "order_adjustments_orderId_requestId_key"
    ON "order_adjustments"("orderId", "requestId");
CREATE INDEX "order_adjustments_orderId_status_idx"
    ON "order_adjustments"("orderId", "status");

CREATE UNIQUE INDEX "fiscal_documents_issueRequestId_key"
    ON "fiscal_documents"("issueRequestId");
CREATE INDEX "fiscal_documents_branchId_createdAt_idx"
    ON "fiscal_documents"("branchId", "createdAt");
CREATE INDEX "fiscal_documents_orderId_kind_idx"
    ON "fiscal_documents"("orderId", "kind");
CREATE INDEX "fiscal_documents_taxProfileVersionId_idx"
    ON "fiscal_documents"("taxProfileVersionId");
CREATE INDEX "fiscal_documents_refundId_idx"
    ON "fiscal_documents"("refundId");
CREATE UNIQUE INDEX "fiscal_documents_one_primary_sale_per_order_key"
    ON "fiscal_documents"("orderId")
    WHERE "kind" = 'PRIMARY_SALE'::"FiscalDocumentKind";
CREATE UNIQUE INDEX "fiscal_documents_document_number_per_branch_series_key"
    ON "fiscal_documents"("branchId", "documentSeries", "documentNumber")
    WHERE "documentSeries" IS NOT NULL AND "documentNumber" IS NOT NULL;
CREATE UNIQUE INDEX "fiscal_documents_one_credit_note_per_refund_key"
    ON "fiscal_documents"("refundId")
    WHERE "kind" = 'CREDIT_NOTE'::"FiscalDocumentKind" AND "refundId" IS NOT NULL;

CREATE UNIQUE INDEX "fiscal_document_lines_fiscalDocumentId_lineNumber_key"
    ON "fiscal_document_lines"("fiscalDocumentId", "lineNumber");
CREATE INDEX "fiscal_document_lines_sourceOrderItemId_idx"
    ON "fiscal_document_lines"("sourceOrderItemId");

CREATE UNIQUE INDEX "refunds_orderId_clientRequestId_key"
    ON "refunds"("orderId", "clientRequestId");

ALTER TABLE "branch_tax_profile_versions"
    ADD CONSTRAINT "branch_tax_profile_versions_branchId_fkey"
    FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_financial_contexts"
    ADD CONSTRAINT "order_financial_contexts_orderId_fkey"
    FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_financial_contexts"
    ADD CONSTRAINT "order_financial_contexts_taxProfileVersionId_fkey"
    FOREIGN KEY ("taxProfileVersionId") REFERENCES "branch_tax_profile_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_adjustments"
    ADD CONSTRAINT "order_adjustments_orderId_fkey"
    FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "fiscal_documents"
    ADD CONSTRAINT "fiscal_documents_branchId_fkey"
    FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fiscal_documents"
    ADD CONSTRAINT "fiscal_documents_orderId_fkey"
    FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fiscal_documents"
    ADD CONSTRAINT "fiscal_documents_taxProfileVersionId_fkey"
    FOREIGN KEY ("taxProfileVersionId") REFERENCES "branch_tax_profile_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fiscal_documents"
    ADD CONSTRAINT "fiscal_documents_parentDocumentId_fkey"
    FOREIGN KEY ("parentDocumentId") REFERENCES "fiscal_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fiscal_documents"
    ADD CONSTRAINT "fiscal_documents_refundId_fkey"
    FOREIGN KEY ("refundId") REFERENCES "refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fiscal_document_lines"
    ADD CONSTRAINT "fiscal_document_lines_fiscalDocumentId_fkey"
    FOREIGN KEY ("fiscalDocumentId") REFERENCES "fiscal_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
