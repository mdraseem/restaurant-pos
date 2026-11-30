import assert from "node:assert/strict";
import test from "node:test";
import nextConfig from "../next.config.ts";

test("official Kitchnlive assets remain scoped to the approved local image path", () => {
  const localPatterns = nextConfig.images?.localPatterns ?? [];

  assert.ok(localPatterns.some((pattern) => pattern.pathname === "/brand/**"));
  assert.ok(!localPatterns.some((pattern) => pattern.pathname === "/**"));
});
