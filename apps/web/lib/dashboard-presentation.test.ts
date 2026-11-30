import assert from "node:assert/strict";
import test from "node:test";
import {
  dashboardDataState,
  kitchenQueueTotal,
  optionalAttentionMetrics,
  tableTotal,
} from "./dashboard-presentation.ts";

test("dashboard never represents a failed summary request as operational zeroes", () => {
  assert.equal(dashboardDataState({ hasBranch: true, isLoading: false, isError: true, hasData: false }), "error");
  assert.equal(dashboardDataState({ hasBranch: true, isLoading: true, isError: false, hasData: false }), "loading");
  assert.equal(dashboardDataState({ hasBranch: false, isLoading: false, isError: false, hasData: false }), "empty");
  assert.equal(dashboardDataState({ hasBranch: true, isLoading: false, isError: true, hasData: true }), "ready");
});

test("dashboard derives status counts only from its branch-scoped summary", () => {
  assert.equal(kitchenQueueTotal({ new: 2, accepted: 1, preparing: 3, ready: 4 }), 6);
  assert.equal(tableTotal({ available: 4, occupied: 2, reserved: 1, cleaning: 1, outOfService: 1 }), 9);
});

test("permission-gated attention metrics remain absent when the API withholds them", () => {
  const summary = {
    lowStock: null,
    customers: 12,
    employees: null,
    unpaidPayrollRuns: 0,
  } as Parameters<typeof optionalAttentionMetrics>[0];
  assert.deepEqual(optionalAttentionMetrics(summary), [
    { id: "customers", label: "Customers", value: 12 },
    { id: "payroll", label: "Payroll to pay", value: 0 },
  ]);
});
