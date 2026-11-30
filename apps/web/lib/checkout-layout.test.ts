import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CHECKOUT_PANEL_FLOW,
  getCheckoutBalancePresentation,
  getCheckoutAdjustmentsSummary,
  getCheckoutValueSummary,
} from "./checkout-layout.ts";

test("checkout keeps payment before optional adjustments and its persistent footer", () => {
  assert.deepEqual(CHECKOUT_PANEL_FLOW, ["order", "payment", "optional", "footer"]);
});

test("checkout balance presentation never turns an over-applied stored-value amount into a negative balance", () => {
  assert.deepEqual(getCheckoutBalancePresentation(40, 60, 15), { showAmountPaid: true, balanceDue: 25 });
  assert.deepEqual(getCheckoutBalancePresentation(10, 0, 15), { showAmountPaid: false, balanceDue: 0 });
});

test("checkout adjustment summary makes entered values visible when its section is collapsed", () => {
  assert.equal(
    getCheckoutAdjustmentsSummary({
      discountMode: "PERCENT",
      discountValue: "10",
      tipAmount: "4",
      pointsToRedeem: "50",
    }),
    "Discount 10% · Tip entered · Loyalty points selected",
  );
});

test("checkout value summary distinguishes entered and applied optional values", () => {
  assert.equal(
    getCheckoutValueSummary({
      couponInput: "SAVE10",
      appliedCoupon: "",
      giftCardCode: "CARD-123",
      giftCardBalance: null,
    }),
    "Coupon entered · Gift card entered",
  );
  assert.equal(
    getCheckoutValueSummary({
      couponInput: "SAVE10",
      appliedCoupon: "SAVE10",
      giftCardCode: "CARD-123",
      giftCardBalance: 25,
    }),
    "Coupon SAVE10 applied · Gift card checked",
  );
});
