import assert from "node:assert/strict";
import test from "node:test";
import { DASHBOARD_QUICK_ACTIONS } from "./dashboard-actions.ts";

test("dashboard quick actions remain navigation-only links to existing operational workflows", () => {
  assert.deepEqual(
    DASHBOARD_QUICK_ACTIONS.map((action) => action.href),
    ["/pos", "/tables", "/reservations", "/kds", "/menu"],
  );
  assert.equal(new Set(DASHBOARD_QUICK_ACTIONS.map((action) => action.label)).size, DASHBOARD_QUICK_ACTIONS.length);
});
