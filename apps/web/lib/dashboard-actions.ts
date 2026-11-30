/** Existing operational destinations only; this list deliberately owns no mutations. */
export const DASHBOARD_QUICK_ACTIONS = [
  { href: "/pos", label: "New order", icon: "order" },
  { href: "/tables", label: "Tables", icon: "tables" },
  { href: "/reservations", label: "New reservation", icon: "reservation" },
  { href: "/kds", label: "Kitchen display", icon: "kitchen" },
  { href: "/menu", label: "Menu", icon: "menu" },
] as const;
