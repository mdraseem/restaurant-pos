# Windows thermal receipt acceptance checklist

This checklist is for physical-printer acceptance only. It does not replace the automated fiscal snapshot tests.

## Setup

- Open a paid order, select **Fiscal receipt**, and verify that an **ISSUED** document loads.
- Confirm the receipt identifies the expected document, order reference (when captured), totals, discounts, tax, and payment methods.
- Select the intended local Windows printer from the browser print dialog. Confirm the printer is online and has paper.

## 58 mm paper

- Choose **58 mm** in the receipt preview.
- In the browser print dialog, choose the 58 mm printer paper size and set scale to **100% / Actual size**; disable browser headers and footers.
- Verify the document number, long item names, quantities, item discounts, GST/tax row, totals, and multiple payment rows all wrap without clipping.
- Verify no blank second page is produced and no total is cut off at the bottom.

## 80 mm paper

- Repeat with **80 mm** selected and an 80 mm printer paper size at **100% / Actual size**.
- Confirm the extra width improves long-name wrapping without changing any financial value.

## Reprints and failures

- Reopen and reprint a historical receipt; compare its line amounts, discounts, tax, total, and tenders with the first print. They must match exactly.
- Test a receipt with multiple tender methods and a receipt with an order-level discount allocation.
- With the printer offline or unavailable, verify the browser reports the printing failure; then restore the printer and reprint the same fiscal document.
- Cancel the browser print dialog and confirm the POS remains usable and the receipt can be printed again.

## Pass criteria

Physical printing passes only when both paper widths print the immutable snapshot accurately at actual size without clipping, unwanted browser chrome, or blank pages.
