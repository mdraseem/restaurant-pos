-- Issued fiscal records are append-only. Checkout creates a DRAFT document
-- and its lines in one transaction, then transitions it to ISSUED; this
-- permits initial line insertion while rejecting all later mutation.

CREATE FUNCTION "prevent_issued_fiscal_document_mutation"()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD."status" = 'ISSUED'::"FiscalDocumentStatus" THEN
    RAISE EXCEPTION 'Issued fiscal documents are immutable'
      USING ERRCODE = '55000';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION "prevent_issued_fiscal_document_line_mutation"()
RETURNS TRIGGER AS $$
DECLARE
  old_status "FiscalDocumentStatus";
  new_status "FiscalDocumentStatus";
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT "status" INTO old_status
    FROM "fiscal_documents"
    WHERE "id" = OLD."fiscalDocumentId";
    IF old_status = 'ISSUED'::"FiscalDocumentStatus" THEN
      RAISE EXCEPTION 'Lines of issued fiscal documents are immutable'
        USING ERRCODE = '55000';
    END IF;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT "status" INTO new_status
    FROM "fiscal_documents"
    WHERE "id" = NEW."fiscalDocumentId";
    IF new_status = 'ISSUED'::"FiscalDocumentStatus" THEN
      RAISE EXCEPTION 'Lines cannot be added to issued fiscal documents'
        USING ERRCODE = '55000';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "fiscal_documents_issued_immutable"
BEFORE UPDATE OR DELETE ON "fiscal_documents"
FOR EACH ROW EXECUTE FUNCTION "prevent_issued_fiscal_document_mutation"();

CREATE TRIGGER "fiscal_document_lines_issued_immutable"
BEFORE INSERT OR UPDATE OR DELETE ON "fiscal_document_lines"
FOR EACH ROW EXECUTE FUNCTION "prevent_issued_fiscal_document_line_mutation"();
