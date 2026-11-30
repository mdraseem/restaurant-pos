import assert from "node:assert/strict";
import test from "node:test";
import { formatMoney } from "./format.ts";

test("formats supported Phase 1 currencies with native precision", () => {
  for (const context of [
    { currency: "AUD", country: "AU" },
    { currency: "INR", country: "IN" },
    { currency: "USD", country: "US" },
    { currency: "GBP", country: "GB" },
    { currency: "EUR", country: "DE" },
  ]) {
    assert.match(formatMoney(12.5, context), /12[,.]50/);
  }
  // Intl applies ISO 4217's zero fraction digits for JPY.
  assert.doesNotMatch(formatMoney(1234, { currency: "JPY", country: "JP" }), /[.,]00/);
});

test("uses the active branch profile for checkout, wallet, and discount amounts", () => {
  const activeBranch = { currency: "AUD", locale: "en-AU", country: "AU" };
  assert.match(formatMoney(20, activeBranch), /\$20\.00/);
  assert.match(formatMoney("7.5", activeBranch), /\$7\.50/);
});

test("independent branch contexts cannot overwrite each other", () => {
  const aud = { currency: "AUD", locale: "en-AU", country: "AU" };
  const inr = { currency: "INR", locale: "en-IN", country: "IN" };
  const firstAud = formatMoney(20, aud);
  const inrAmount = formatMoney(20, inr);

  assert.match(firstAud, /^\$20\.00$/);
  assert.match(inrAmount, /₹\s?20\.00/);
  assert.equal(formatMoney(20, aud), firstAud);
});

test("falls back to a legacy branch country when no profile locale exists", () => {
  assert.match(formatMoney(12.5, { currency: "GBP", country: "GB" }), /£12\.50/);
});
