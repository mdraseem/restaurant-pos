import assert from "node:assert/strict";
import test from "node:test";
import { getSelectedTable, getTableActionAvailability, getTableStatusPresentation } from "./table-action-panel.ts";

test("selects only a table on the active floor and clears invalid panel context", () => {
  const tables = [{ id: "table-1", number: "1" }, { id: "table-3", number: "3" }];

  assert.deepEqual(getSelectedTable(tables, "table-3"), { id: "table-3", number: "3" });
  assert.equal(getSelectedTable(tables, "other-floor-table"), null);
  assert.equal(getSelectedTable(tables, null), null);
});

test("preserves the existing status-specific table operations", () => {
  assert.deepEqual(getTableActionAvailability("OCCUPIED"), {
    canAddRound: true,
    canBill: true,
    canMerge: true,
    canStartOrder: false,
  });
  assert.deepEqual(getTableActionAvailability("AVAILABLE"), {
    canAddRound: false,
    canBill: false,
    canMerge: false,
    canStartOrder: true,
  });
  assert.equal(getTableActionAvailability("OUT_OF_SERVICE").canStartOrder, false);
});

test("table status presentation covers every server-supported status without inventing a new state", () => {
  assert.deepEqual(getTableStatusPresentation("AVAILABLE"), { label: "Available", isServiceActive: false });
  assert.deepEqual(getTableStatusPresentation("OCCUPIED"), { label: "Occupied", isServiceActive: true });
  assert.deepEqual(getTableStatusPresentation("RESERVED"), { label: "Reserved", isServiceActive: true });
  assert.deepEqual(getTableStatusPresentation("OUT_OF_SERVICE"), { label: "Out of service", isServiceActive: false });
});
