import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const settingsPage = readFileSync(
  new URL("../app/(dashboard)/settings/page.tsx", import.meta.url),
  "utf8",
);

test("keeps Settings monetary labels bound to persisted currency, not the draft input", () => {
  assert.match(settingsPage, /const persistedCurrency = restaurant\.currency;/);
  assert.match(settingsPage, /value=\{currency\}/);
  assert.match(settingsPage, /setCurrency\(e\.target\.value\.toUpperCase\(\)\)/);

  for (const label of [
    ">{persistedCurrency}</span>",
    "{persistedCurrency} 10",
    "rewards ({persistedCurrency})",
    "accepted ({persistedCurrency}, 0 = no minimum)",
  ]) {
    assert.ok(settingsPage.includes(label), `expected persisted currency in ${label}`);
  }
});
