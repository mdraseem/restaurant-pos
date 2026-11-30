import assert from "node:assert/strict";
import test from "node:test";
import { getCashPaymentIssue } from "./cash-checkout.ts";

const valid = {
  workstationLoading: false,
  workstationAvailable: true,
  terminalBranchId: "demo-branch",
  branchId: "demo-branch",
  drawersLoading: false,
  drawersFailed: false,
  activeDrawerCount: 1,
  selectedDrawerId: "drawer-a",
  configuredDefaultDrawerId: null,
};

test("an activated terminal without a default drawer requires an explicit active drawer", () => {
  assert.equal(
    getCashPaymentIssue({ ...valid, selectedDrawerId: "" }),
    "This terminal has no default cash drawer. Select an active branch drawer.",
  );
});

test("an eligible alternative active drawer clears the cash checkout blocker", () => {
  assert.equal(getCashPaymentIssue(valid), null);
});

test("a missing open shift explains the cash checkout block", () => {
  assert.equal(
    getCashPaymentIssue({ ...valid, activeDrawerCount: 0, selectedDrawerId: "" }),
    "No active cash shift is available. Open a cash shift before taking cash.",
  );
});

test("missing, invalid, and cross-branch workstation sessions remain blocked", () => {
  assert.equal(
    getCashPaymentIssue({ ...valid, workstationAvailable: false }),
    "Activate this workstation before taking a cash payment.",
  );
  assert.equal(
    getCashPaymentIssue({ ...valid, terminalBranchId: "other-branch" }),
    "This workstation terminal is assigned to another branch.",
  );
});
