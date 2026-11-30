import assert from "node:assert/strict";
import test from "node:test";
import { dashboardConnectionCopy, dashboardLocale, formatDashboardCurrency } from "./dashboard-preview.ts";

test("derives an optional display locale from configured branch country", () => {
  assert.equal(dashboardLocale("au"), "en-AU");
  assert.equal(dashboardLocale(""), undefined);
  assert.equal(dashboardLocale("australia"), undefined);
});

test("formats dashboard revenue with the configured currency", () => {
  const formatted = formatDashboardCurrency(1234.5, "AUD", "AU");
  assert.match(formatted, /\$1,234\.50/);
});

test("connection copy distinguishes a socket state from operational data", () => {
  assert.deepEqual(dashboardConnectionCopy("live"), { label: "Live updates connected", tone: "success" });
  assert.deepEqual(dashboardConnectionCopy("offline"), { label: "Live updates unavailable", tone: "critical" });
});
