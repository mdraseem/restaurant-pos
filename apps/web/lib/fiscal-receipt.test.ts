import assert from "node:assert/strict";
import test from "node:test";
import { formatMinorMoney, formatSnapshotMoney, issuedFiscalDocumentId, receiptIdentity, receiptLineAmounts, receiptPaperClass, receiptPaymentSummary, validateReceiptSnapshot } from "./fiscal-receipt.ts";

test("presents exact persisted decimal and frozen discount values", () => {
  assert.match(formatSnapshotMoney("100.00", "AUD", "en-AU"), /\$100\.00/);
  assert.deepEqual(receiptLineAmounts({ version: 1, originalGrossMinor: 10000, discountMinor: 2000, payableGrossMinor: 8000, taxMinor: 727 }), { originalGrossMinor: 10000, discountMinor: 2000, payableGrossMinor: 8000, taxMinor: 727 });
  assert.match(formatMinorMoney(2000, "AUD", "en-AU"), /\$20\.00/);
});

test("formats a historic receipt from its saved currency, not the active branch currency", () => {
  const savedGbpReceipt = formatSnapshotMoney("100.00", "GBP", "en-GB");
  const activeInrBranch = formatSnapshotMoney("100.00", "INR", "en-IN");

  assert.equal(savedGbpReceipt, "£100.00");
  assert.match(activeInrBranch, /₹\s?100\.00/);
  assert.equal(formatSnapshotMoney("100.00", "GBP", "en-GB"), savedGbpReceipt);
});

test("uses issuer and order identity captured in the fiscal snapshot, not mutable branch data", () => {
  assert.deepEqual(receiptIdentity({ version: 1, issuer: { restaurantName: "Snapshot Bistro", branchName: "Harbour", orderNumber: "ORD-42" } }), { restaurantName: "Snapshot Bistro", branchName: "Harbour", orderReference: "ORD-42" });
  assert.deepEqual(receiptIdentity({ version: 1 }), { restaurantName: null, branchName: null, orderReference: null });
});

test("summarises final partial payments without exposing payment references", () => {
  assert.deepEqual(receiptPaymentSummary({ payments: [{ method: "CARD", amountMinor: 3000 }, { method: "CASH", amountMinor: 5000, reference: "secret" }] }, "AUD", "en-AU"), [{ method: "CARD", amount: "$30.00" }, { method: "CASH", amount: "$50.00" }]);
});

test("keeps long purchased descriptions and multiple quantities in the persisted receipt model", () => {
  const longDescription = "Chef's slow-braised seasonal mushroom, roasted garlic and herb risotto with parmesan";
  const snapshot = {
    status: "ISSUED",
    currency: "AUD",
    subtotalAmount: "1234.56",
    discountAmount: "34.56",
    taxAmount: "109.09",
    totalAmount: "1200.00",
    lines: [{ nameSnapshot: `3 × ${longDescription}`, grossAmount: "1200.00", adjustmentSnapshot: { version: 1, originalGrossMinor: 123456, discountMinor: 3456, payableGrossMinor: 120000, taxMinor: 10909 } }],
  };
  assert.equal(validateReceiptSnapshot(snapshot).printable, true);
  assert.equal(snapshot.lines[0].nameSnapshot.includes(longDescription), true);
  assert.equal(formatSnapshotMoney(snapshot.totalAmount, snapshot.currency, "en-AU"), "$1,200.00");
});

test("reports missing and malformed issued receipt snapshots without using current order data", () => {
  assert.equal(issuedFiscalDocumentId([]), null);
  assert.equal(issuedFiscalDocumentId([{ id: "draft", status: "DRAFT" }]), null);
  assert.equal(issuedFiscalDocumentId([{ id: "issued", status: "ISSUED" }]), "issued");
  const invalid = validateReceiptSnapshot({
    status: "ISSUED", currency: "AUD", subtotalAmount: "100.00", discountAmount: "0", taxAmount: "0", totalAmount: "broken",
    lines: [{ nameSnapshot: "Historic item", grossAmount: "100.00", adjustmentSnapshot: null }],
  });
  assert.equal(invalid.printable, false);
  assert.match(invalid.message ?? "", /invalid monetary snapshot/i);
});

test("allows a complete historic document while flagging only missing optional allocation detail", () => {
  const result = validateReceiptSnapshot({
    status: "ISSUED", currency: "AUD", subtotalAmount: "100.00", discountAmount: "0.00", taxAmount: "9.09", totalAmount: "100.00",
    lines: [{ nameSnapshot: "Historic item", grossAmount: "100.00", adjustmentSnapshot: { version: 99 } }],
  });
  assert.equal(result.printable, true);
  assert.equal(result.warnings.length, 1);
});

test("rejects malformed frozen allocations and supports both narrow paper widths", () => {
  assert.equal(receiptLineAmounts({ version: 1, originalGrossMinor: 100, discountMinor: 101, payableGrossMinor: 0, taxMinor: 0 }), null);
  assert.equal(receiptPaperClass("58"), "max-w-[58mm]");
  assert.equal(receiptPaperClass("80"), "max-w-[80mm]");
});
