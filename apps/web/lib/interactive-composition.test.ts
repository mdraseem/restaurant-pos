import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const webRoot = resolve(import.meta.dirname, "..");

test("link-rendered buttons opt out of Base UI native-button composition", () => {
  const source = readFileSync(resolve(webRoot, "components/ui/button.tsx"), "utf8");
  assert.match(source, /nativeButton=\{render \? false : nativeButton\}/);
});

test("recent transaction actions are sibling controls, never nested buttons", () => {
  const source = readFileSync(resolve(webRoot, "app/(dashboard)/dashboard/page.tsx"), "utf8");
  const transactionSection = source.slice(source.indexOf("Recent transactions"), source.indexOf("Order channels"));
  assert.match(transactionSection, /<div key=\{order\.id\}/);
  assert.match(transactionSection, /<\/button>\s*<div className="shrink-0">\s*<RefundDialog/);
});
