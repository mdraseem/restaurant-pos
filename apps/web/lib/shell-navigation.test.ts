import assert from "node:assert/strict";
import test from "node:test";
import { groupNavigationItems } from "./shell-navigation.ts";

test("shell navigation groups items without changing their supplied order", () => {
  const items = [
    { group: "business" as const, href: "/settings" },
    { group: "workspace" as const, href: "/pos" },
    { group: "workspace" as const, href: "/orders" },
  ];

  assert.deepEqual(
    groupNavigationItems(items),
    [
      { id: "workspace", label: "Workspace", items: [items[1], items[2]] },
      { id: "business", label: "Business", items: [items[0]] },
    ],
  );
});
