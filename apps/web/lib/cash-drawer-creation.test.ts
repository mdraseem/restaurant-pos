import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { shouldShowCashDrawerForm, validateCashDrawerName } from "./cash-drawer-creation.ts";

const accountingPage = readFileSync(
  resolve(import.meta.dirname, "../app/(dashboard)/accounting/page.tsx"),
  "utf8",
);

test("the first drawer form remains available for an empty branch", () => {
  assert.equal(shouldShowCashDrawerForm({ drawerCount: 0, drawersLoading: false, creatingDrawer: false }), true);
});

test("an additional drawer form opens only after the user requests it and closes on cancellation", () => {
  assert.equal(shouldShowCashDrawerForm({ drawerCount: 1, drawersLoading: false, creatingDrawer: false }), false);
  assert.equal(shouldShowCashDrawerForm({ drawerCount: 1, drawersLoading: false, creatingDrawer: true }), true);
  assert.equal(shouldShowCashDrawerForm({ drawerCount: 1, drawersLoading: false, creatingDrawer: false }), false);
});

test("drawer names are required before a creation request is sent", () => {
  assert.equal(validateCashDrawerName("   "), "Enter a drawer name");
  assert.equal(validateCashDrawerName("Front counter"), null);
});

test("drawer creation keeps authorization, API errors, selection, and shift opening intact", () => {
  assert.match(accountingPage, /hasPermission\(currentUser\?\.user, "accounting\.manage"\)/);
  assert.match(accountingPage, /canManageCash && !showDrawerForm/);
  assert.match(accountingPage, /setDrawerId\(drawer\.id\)/);
  assert.match(accountingPage, /onError: \(error\) => toast\.error\(errMsg\(error\)\)/);
  assert.match(accountingPage, /openShift\.mutate/);
});
