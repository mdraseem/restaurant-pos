import assert from "node:assert/strict";
import test from "node:test";
import { getKdsStatusPresentation } from "./kds-presentation.ts";

test("KDS status presentation retains the supported operational states", () => {
  assert.deepEqual(
    ["NEW", "ACCEPTED", "PREPARING", "READY"].map((status) =>
      getKdsStatusPresentation(status as "NEW" | "ACCEPTED" | "PREPARING" | "READY").label,
    ),
    ["New", "Accepted", "Preparing", "Ready"],
  );
});

test("KDS status presentation supplies an accessible count treatment for every lane", () => {
  for (const status of ["NEW", "ACCEPTED", "PREPARING", "READY"] as const) {
    const presentation = getKdsStatusPresentation(status);
    assert.match(presentation.laneClassName, /border-/);
    assert.match(presentation.countClassName, /text-/);
  }
});
