import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const webRoot = resolve(import.meta.dirname, "..");
const readWebFile = (path: string) => readFileSync(resolve(webRoot, path), "utf8");

test("Settings navigation no longer exposes the removed Updates tab", () => {
  const tabs = readWebFile("components/settings/settings-tabs.tsx");
  assert.doesNotMatch(tabs, /label: "Updates"/);
  assert.doesNotMatch(tabs, /\/settings\/updates/);
});

test("the legacy Updates route redirects to General Settings without rendering updater controls", () => {
  const page = readWebFile("app/(dashboard)/settings/updates/page.tsx");
  assert.match(page, /redirect\("\/settings"\)/);
  assert.doesNotMatch(page, /Application Updates|Check for update|View release notes|useUpdateCheck/);
});

test("other operational Settings tabs remain in the navigation", () => {
  const tabs = readWebFile("components/settings/settings-tabs.tsx");
  for (const label of ["General", "Staff", "Roles", "Audit Log", "Backup", "Integrations", "API Keys", "Security", "Webhooks"]) {
    assert.match(tabs, new RegExp(`label: "${label}"`));
  }
});
