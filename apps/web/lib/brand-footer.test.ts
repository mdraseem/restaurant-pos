import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const footerSource = readFileSync(
  resolve(import.meta.dirname, "../components/layout/brand-footer.tsx"),
  "utf8",
);

test("sidebar footer uses the Kitchnlive support and product destinations", () => {
  assert.match(footerSource, /href="https:\/\/kitchnlive\.vercel\.app\/contact"/);
  assert.match(footerSource, /href="https:\/\/kitchnlive\.vercel\.app"/);
  assert.match(footerSource, />\s*Kitchnlive\s*</);
  assert.doesNotMatch(footerSource, /Based on Nodedr OrderRestro · AGPL-3\.0/);
});

test("external sidebar footer links preserve safe new-tab and focus behavior", () => {
  assert.equal((footerSource.match(/target="_blank"/g) ?? []).length, 2);
  assert.equal((footerSource.match(/rel="noopener noreferrer"/g) ?? []).length, 2);
  assert.equal((footerSource.match(/focus-visible:outline-sidebar-ring/g) ?? []).length, 2);
});
