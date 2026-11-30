import assert from "node:assert/strict";
import test from "node:test";
import { formatOrderListTotal } from "./order-list-money.ts";

test("formats every historical order with its saved financial context", () => {
  const activeBranch = (amount: number | string) => `AUD ${amount}`;

  assert.equal(
    formatOrderListTotal("20.00", { currency: "USD", locale: "en-US" }, activeBranch),
    "$20.00",
  );
  assert.equal(
    formatOrderListTotal("20.00", { currency: "GBP", locale: "en-GB" }, activeBranch),
    "£20.00",
  );
});

test("uses the active branch formatter only for legacy orders without a saved context", () => {
  const activeBranch = (amount: number | string) => `AUD ${amount}`;
  assert.equal(formatOrderListTotal("20.00", null, activeBranch), "AUD 20.00");
});
