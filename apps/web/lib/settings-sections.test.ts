import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SETTINGS_SECTIONS, settingsSectionFrom, settingsSectionHref } from "./settings-sections.ts";

test("every section round-trips through its own link", () => {
  for (const { id } of SETTINGS_SECTIONS) {
    const url = new URL(settingsSectionHref(id), "http://localhost");
    assert.equal(url.pathname, "/settings");
    assert.equal(settingsSectionFrom(url.searchParams.get("section")), id);
  }
});

test("a missing or unknown section opens Restaurant", () => {
  for (const value of [null, undefined, "", "nope"]) assert.equal(settingsSectionFrom(value), "restaurant");
});

test("Settings renders a panel for every section and keeps it mounted so drafts survive", () => {
  const page = readFileSync(new URL("../app/(dashboard)/settings/page.tsx", import.meta.url), "utf8");
  for (const { id } of SETTINGS_SECTIONS) {
    assert.ok(page.includes(`<TabsContent value="${id}" keepMounted>`), id);
  }
});
