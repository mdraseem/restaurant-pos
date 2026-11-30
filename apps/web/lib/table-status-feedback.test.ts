import assert from "node:assert/strict";
import test from "node:test";
import { getTableStatusUpdateErrorMessage } from "./table-status-feedback.ts";

test("preserves the server's open-bill conflict guidance for table status changes", () => {
  const error = Object.assign(
    new Error("This table has an open bill (#20261104-0001) - pay or cancel it first"),
    { status: 409 },
  );

  assert.equal(getTableStatusUpdateErrorMessage(error), "This table has an open bill (#20261104-0001) - pay or cancel it first");
});

test("uses a safe fallback when a table status request cannot reach the server", () => {
  assert.equal(getTableStatusUpdateErrorMessage(new Error("network unavailable")), "Could not update table status");
});
