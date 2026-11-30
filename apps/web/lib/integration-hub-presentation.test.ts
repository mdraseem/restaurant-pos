import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const page = readFileSync(
  resolve(import.meta.dirname, "../app/(dashboard)/settings/integrations/page.tsx"),
  "utf8",
);

test("delivery integration settings expose only the provider-neutral custom webhook setup", () => {
  assert.match(page, /filter\(\(p\) => p\.key === "aggregator"\)/);
  assert.match(page, /Custom Integration/);
  assert.doesNotMatch(page, /Food delivery platforms/);
  assert.doesNotMatch(page, /Zomato orders|Swiggy orders/);
});

test("integration status copy does not treat saved configuration as verification", () => {
  assert.match(page, /PENDING_CONFIGURATION: \{ label: "Configured — awaiting verification"/);
  assert.match(page, /CONNECTED: \{ label: "Verified"/);
  assert.match(page, /only a correctly signed delivery or ping can do that/);
  assert.doesNotMatch(page, /\{c \? "Configure" : "Connect"\}/);
});

test("implemented custom integration and existing authorized automation links remain available", () => {
  assert.match(page, /href="\/settings\/webhooks"/);
  assert.match(page, /href="\/settings\/api-keys"/);
  assert.match(page, /onClick=\{onConfigure\}>\{c \? "Configure" : "Set up"\}/);
});
