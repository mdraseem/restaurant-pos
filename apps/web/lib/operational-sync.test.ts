import assert from "node:assert/strict";
import { test } from "node:test";
import { getOperationalInvalidationKeys, getOperationalRefreshState } from "./operational-sync.ts";

const keys = (event: Parameters<typeof getOperationalInvalidationKeys>[1]) =>
  getOperationalInvalidationKeys("branch-1", event).map((key) => key.join("/"));

test("order creation and settlement refresh the floor, active orders, and summary", () => {
  for (const event of ["ORDER_CREATED", "ORDER_SETTLED"] as const) {
    const invalidations = keys(event);
    assert.deepEqual(invalidations, ["orders", "floors/branch-1", "dashboard/summary/branch-1"]);
  }
});

test("cancellation retains server-authoritative table, order, kitchen, and dashboard refreshes", () => {
  assert.deepEqual(keys("ORDER_CANCELLED"), ["orders", "floors/branch-1", "kds", "dashboard"]);
});

test("manual table status changes refresh both floor and active-order data without duplicate keys", () => {
  const invalidations = keys("TABLE_STATUS_CHANGED");
  assert.deepEqual(invalidations, ["orders", "floors/branch-1"]);
  assert.equal(new Set(invalidations).size, invalidations.length);
});

test("a failed refresh preserves confirmed table data instead of presenting zero tables", () => {
  assert.equal(getOperationalRefreshState(true, true), "STALE_DATA");
  assert.equal(getOperationalRefreshState(false, true), "INITIAL_ERROR");
  assert.equal(getOperationalRefreshState(true, false), "READY");
});
