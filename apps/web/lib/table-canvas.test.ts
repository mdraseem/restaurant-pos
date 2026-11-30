import assert from "node:assert/strict";
import test from "node:test";
import {
  getManagedTableId,
  getTableCanvasFitScale,
  getTableCanvasFrame,
  getTableCanvasViewport,
  TABLE_ACTION_MENU_CLASS_NAME,
  TABLE_ACTION_MENU_POSITIONING,
} from "./table-canvas.ts";

test("keeps negative-coordinate tables inside the management canvas without changing their stored coordinates", () => {
  const tables = [
    { posX: 160, posY: -200, width: 80, height: 80 },
    { posX: 360, posY: -160, width: 80, height: 80 },
    { posX: 360, posY: 0, width: 80, height: 80 },
  ];

  const frame = getTableCanvasFrame(tables);

  assert.equal(frame.offsetX, -120);
  assert.equal(frame.offsetY, 240);
  assert.ok(frame.height >= 360);

  for (const table of tables) {
    assert.ok(table.posX + frame.offsetX >= 0);
    assert.ok(table.posY + frame.offsetY >= 0);
    assert.ok(table.posX + frame.offsetX + table.width <= frame.width);
    assert.ok(table.posY + frame.offsetY + table.height <= frame.height);
  }
});

test("preserves the existing origin when every table already has non-negative coordinates", () => {
  const frame = getTableCanvasFrame([{ posX: 20, posY: 40, width: 80, height: 80 }]);

  assert.equal(frame.offsetX, 20);
  assert.equal(frame.offsetY, 0);
  assert.equal(frame.width, 400);
  assert.equal(frame.height, 320);
});

test("fits a wide management canvas in read-only mode while retaining 1:1 editing", () => {
  assert.equal(getTableCanvasFitScale(800, 600, false), 0.75);
  assert.equal(getTableCanvasFitScale(800, 900, false), 1.125);
  assert.equal(getTableCanvasFitScale(800, 600, true), 1);
});

test("centers a compact authored footprint and fits a wide one without cropping", () => {
  const compact = getTableCanvasViewport({ width: 400, height: 320 }, 800, false);
  assert.equal(compact.scale, 1.35);
  assert.equal(compact.width, 800);
  assert.equal(compact.canvasLeft, 130);

  const wide = getTableCanvasViewport({ width: 1_000, height: 320 }, 600, false);
  assert.equal(wide.scale, 0.6);
  assert.equal(wide.width, 600);
  assert.equal(wide.canvasLeft, 0);

  const edit = getTableCanvasViewport({ width: 1_000, height: 320 }, 600, true);
  assert.equal(edit.scale, 1);
  assert.equal(edit.width, 1_000);
});

test("keeps the requested management context only when the table remains on the active floor", () => {
  const tables = [{ id: "table-1" }, { id: "table-3" }];

  assert.equal(getManagedTableId(tables, "table-3"), "table-3");
  assert.equal(getManagedTableId(tables, "other-floor-table"), null);
  assert.equal(getManagedTableId(tables, null), null);
});

test("table action menus use the existing collision-aware viewport positioning", () => {
  assert.equal(TABLE_ACTION_MENU_POSITIONING.side, "bottom");
  assert.equal(TABLE_ACTION_MENU_POSITIONING.positionMethod, "fixed");
  assert.equal(TABLE_ACTION_MENU_POSITIONING.collisionPadding, 12);
  assert.deepEqual(TABLE_ACTION_MENU_POSITIONING.collisionAvoidance, {
    side: "flip",
    align: "shift",
    fallbackAxisSide: "none",
  });
  assert.match(TABLE_ACTION_MENU_CLASS_NAME, /w-64/);
  assert.match(TABLE_ACTION_MENU_CLASS_NAME, /min-h-11/);
  assert.match(TABLE_ACTION_MENU_CLASS_NAME, /whitespace-nowrap/);
});
