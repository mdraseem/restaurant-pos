import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const webRoot = resolve(import.meta.dirname, "..");
const terminalsPage = readFileSync(
  resolve(webRoot, "app/(dashboard)/settings/terminals/page.tsx"),
  "utf8",
);

test("active terminals expose the workstation enrollment management flow", () => {
  assert.match(terminalsPage, /setEnrolling\(terminal\)/);
  assert.match(terminalsPage, />Workstations<\/Button>/);
  assert.match(terminalsPage, /disabled=\{!terminal\.isActive\}/);
  assert.match(terminalsPage, /One-time credential/);
  assert.match(terminalsPage, /Copy this now\. It is never shown again/);
});

test("enrollment history only renders non-secret metadata and supports revocation", () => {
  assert.match(terminalsPage, /workstationLabel/);
  assert.match(terminalsPage, /issuedAt/);
  assert.match(terminalsPage, /lastUsedAt/);
  assert.match(terminalsPage, /enrollment\.revoke\.mutate/);
  assert.doesNotMatch(terminalsPage, /credentialHash/);
});
