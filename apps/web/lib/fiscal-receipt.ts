import { formatMoney } from "./format.ts";

export type ReceiptPaperWidth = "58" | "80";

export interface ReceiptSnapshotDocument {
  status: string;
  currency: string;
  subtotalAmount: string;
  discountAmount: string;
  taxAmount: string;
  totalAmount: string;
  lines: { nameSnapshot: string; grossAmount: string; adjustmentSnapshot: unknown }[];
}

export function issuedFiscalDocumentId(documents: readonly { id: string; status: string }[] | undefined) {
  return documents?.find((document) => document.status === "ISSUED")?.id ?? null;
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function minor(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** Formats persisted decimal values without converting a monetary amount to a JS float. */
export function formatSnapshotMoney(value: string, currency: string, locale?: string | null): string {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return `${currency} ${value}`;
  return formatMoney(`${match[1]}.${(match[2] ?? "").padEnd(2, "0")}`, { currency, locale });
}

export function receiptIdentity(headerSnapshot: unknown) {
  const issuer = isRecord(headerSnapshot) && isRecord(headerSnapshot.issuer)
    ? headerSnapshot.issuer
    : null;
  return {
    restaurantName: typeof issuer?.restaurantName === "string" ? issuer.restaurantName : null,
    branchName: typeof issuer?.branchName === "string" ? issuer.branchName : null,
    orderReference: typeof issuer?.orderNumber === "string" ? issuer.orderNumber : null,
  };
}

function isPersistedDecimal(value: string) {
  return /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(value);
}

/**
 * A legacy document can omit optional issuer and allocation details, but a
 * document with malformed persisted amounts is never printable. This prevents
 * a receipt from implying an amount we cannot verify from its own snapshot.
 */
export function validateReceiptSnapshot(document: ReceiptSnapshotDocument) {
  if (document.status !== "ISSUED") {
    return { printable: false, message: "Only an issued fiscal document can be printed.", warnings: [] as string[] };
  }
  if (!document.currency || ![document.subtotalAmount, document.discountAmount, document.taxAmount, document.totalAmount].every(isPersistedDecimal)) {
    return { printable: false, message: "This fiscal document has invalid monetary snapshot data and cannot be printed.", warnings: [] as string[] };
  }
  if (document.lines.some((line) => !line.nameSnapshot || !isPersistedDecimal(line.grossAmount))) {
    return { printable: false, message: "This fiscal document has incomplete line-item data and cannot be printed.", warnings: [] as string[] };
  }
  const warnings: string[] = [];
  if (document.lines.some((line) => line.adjustmentSnapshot !== null && receiptLineAmounts(line.adjustmentSnapshot) === null)) {
    warnings.push("Some historic line discount details are unavailable; printed totals remain the issued snapshot totals.");
  }
  return { printable: true, message: null, warnings };
}

/** Uses the frozen allocation snapshot only; it never derives prices from current menu data. */
export function receiptLineAmounts(adjustmentSnapshot: unknown) {
  if (!isRecord(adjustmentSnapshot) || adjustmentSnapshot.version !== 1) return null;
  const originalGrossMinor = minor(adjustmentSnapshot.originalGrossMinor);
  const discountMinor = minor(adjustmentSnapshot.discountMinor);
  const payableGrossMinor = minor(adjustmentSnapshot.payableGrossMinor);
  const taxMinor = minor(adjustmentSnapshot.taxMinor);
  if (
    originalGrossMinor === null || discountMinor === null || payableGrossMinor === null || taxMinor === null ||
    discountMinor > originalGrossMinor || payableGrossMinor !== originalGrossMinor - discountMinor || taxMinor > payableGrossMinor
  ) return null;
  return { originalGrossMinor, discountMinor, payableGrossMinor, taxMinor };
}

export function formatMinorMoney(value: number, currency: string, locale?: string | null): string {
  if (!Number.isSafeInteger(value) || value < 0) return `${currency} —`;
  return formatSnapshotMoney(`${Math.floor(value / 100)}.${String(value % 100).padStart(2, "0")}`, currency, locale);
}

export function receiptPaymentSummary(paymentSnapshot: unknown, currency: string, locale?: string | null) {
  if (!isRecord(paymentSnapshot) || !Array.isArray(paymentSnapshot.payments)) return [];
  return paymentSnapshot.payments.flatMap((payment) => {
    if (!isRecord(payment) || typeof payment.method !== "string" || minor(payment.amountMinor) === null) return [];
    return [{ method: payment.method.replaceAll("_", " "), amount: formatMinorMoney(payment.amountMinor as number, currency, locale) }];
  });
}

export function receiptPaperClass(width: ReceiptPaperWidth) {
  return width === "58" ? "max-w-[58mm]" : "max-w-[80mm]";
}
