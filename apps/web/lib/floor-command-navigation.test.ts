import assert from "node:assert/strict";
import test from "node:test";
import { getFloorCommandContext, getFloorCommandHref, getSafeFloorCommandReturnHref, getTableManagementHref } from "./floor-command-navigation.ts";

test("table management navigation preserves real floor/table IDs and Floor Command view context", () => {
  const context = { floorId: "floor-1", tableId: "table-3", mode: "2d" as const, statusFilter: "OCCUPIED" as const };
  const href = getTableManagementHref(context);
  const url = new URL(href, "https://kitchnlive.local");

  assert.equal(url.pathname, "/tables");
  assert.equal(url.searchParams.get("floorId"), "floor-1");
  assert.equal(url.searchParams.get("tableId"), "table-3");
  assert.equal(getSafeFloorCommandReturnHref(url.searchParams.get("returnTo")), getFloorCommandHref(context));
});

test("Floor Command context rejects invalid mode/filter values without accepting unsafe return paths", () => {
  const context = getFloorCommandContext(new URLSearchParams("floorId=floor-1&tableId=table-3&mode=sideways&statusFilter=UNKNOWN"));

  assert.deepEqual(context, { floorId: "floor-1", tableId: "table-3", mode: "3d", statusFilter: "ALL" });
  assert.equal(getSafeFloorCommandReturnHref("https://outside.example/scene-preview"), null);
  assert.equal(getSafeFloorCommandReturnHref("/tables?floorId=floor-1"), null);
});

test("return context retains a valid view/filter when a removed table is no longer present", () => {
  const returnTo = getSafeFloorCommandReturnHref("/scene-preview?floorId=floor-1&tableId=removed-table&mode=3d&statusFilter=RESERVED");

  assert.equal(returnTo, "/scene-preview?mode=3d&statusFilter=RESERVED&floorId=floor-1&tableId=removed-table");
});
