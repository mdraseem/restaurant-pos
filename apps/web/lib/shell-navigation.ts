export const NAVIGATION_GROUPS = [
  { id: "workspace", label: "Workspace" },
  { id: "restaurant", label: "Restaurant" },
  { id: "business", label: "Business" },
] as const;

export type NavigationGroupId = (typeof NAVIGATION_GROUPS)[number]["id"];

export function groupNavigationItems<T extends { group: NavigationGroupId }>(items: readonly T[]) {
  return NAVIGATION_GROUPS.map((group) => ({
    ...group,
    items: items.filter((item) => item.group === group.id),
  })).filter((group) => group.items.length > 0);
}
