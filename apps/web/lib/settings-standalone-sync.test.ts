import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

test("standalone Settings retains other tabs and their permission checks without sync navigation", () => {
  const tabs = read("components/settings/settings-tabs.tsx");
  assert.doesNotMatch(tabs, /\/settings\/sync|label: "Server Sync"/);
  for (const entry of [
    'label: "General", href: "/settings"',
    'label: "POS Terminals", href: "/settings/terminals", permission: "settings.manage"',
    'label: "Staff", href: "/settings/staff", permission: "users.manage"',
    'label: "Roles", href: "/settings/roles", permission: "roles.manage"',
    'label: "Backup", href: "/settings/backup", permission: "backup.manage"',
    'label: "Integrations", href: "/settings/integrations", permission: "settings.manage"',
  ]) assert.ok(tabs.includes(entry), entry);
  assert.match(tabs, /hasPermission\(user, tab\.permission\)/);
});

test("direct sync route renders an informational page without mounting synchronization", () => {
  const page = read("app/(dashboard)/settings/sync/page.tsx");
  assert.match(page, /Database synchronization unavailable/);
  assert.match(page, /standalone mode using a local restaurant/);
  assert.match(page, /Central database synchronization is not available/);
  assert.match(page, /href="\/settings"/);
  assert.doesNotMatch(page, /use-sync|server-sync-legacy|useSync|api\.|fetch\(|adopt|refetchInterval/i);
});

test("retained sync UI is the only consumer of sync hooks and is not imported by the app", () => {
  const sources = (dir: string): string[] =>
    readdirSync(resolve(root, dir), { withFileTypes: true }).flatMap((entry) => {
      const path = `${dir}/${entry.name}`;
      return entry.isDirectory() ? sources(path) : /\.(ts|tsx)$/.test(path) ? [path] : [];
    });
  const files = ["app", "components", "hooks", "lib"].flatMap(sources)
    .filter((path) => !path.endsWith(".test.ts"));
  const consumers = files.filter((path) => /from ["']@\/hooks\/use-sync["']/.test(read(path)));
  assert.deepEqual(consumers, ["components/settings/server-sync-legacy.tsx"]);
  assert.deepEqual(files.filter((path) => /from ["'][^"']*server-sync-legacy["']/.test(read(path))), []);
  assert.match(read("hooks/use-sync.ts"), /refetchInterval: 10_000/);
});
