import {
  CalendarClock,
  Clock,
  Truck,
  Users,
  Landmark,
  BarChart3,
  Megaphone,
  Wrench,
  ChefHat,
  LayoutDashboard,
  ClipboardList,
  LayoutGrid,
  Package,
  Settings,
  ShoppingCart,
  UsersRound,
  UtensilsCrossed,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  group: "workspace" | "restaurant" | "business";
  labelKey: string;
  href: string;
  icon: LucideIcon;
  permission?: string;
}

export const NAV_ITEMS: NavItem[] = [
  { group: "workspace", labelKey: "nav.dashboard", href: "/dashboard", icon: LayoutDashboard, permission: "dashboard.sales.view" },
  { group: "workspace", labelKey: "nav.pos", href: "/pos", icon: ShoppingCart, permission: "orders.create" },
  { group: "workspace", labelKey: "nav.orders", href: "/orders", icon: ClipboardList, permission: "orders.create" },
  { group: "workspace", labelKey: "nav.tables", href: "/tables", icon: LayoutGrid, permission: "tables.view" },
  {
    group: "workspace",
    labelKey: "nav.reservations",
    href: "/reservations",
    icon: CalendarClock,
    permission: "reservations.manage",
  },
  { group: "workspace", labelKey: "nav.kds", href: "/kds", icon: ChefHat, permission: "kds.manage" },
  { group: "restaurant", labelKey: "nav.menu", href: "/menu", icon: UtensilsCrossed, permission: "menu.view" },
  { group: "restaurant", labelKey: "nav.customers", href: "/customers", icon: UsersRound, permission: "customers.manage" },
  { group: "restaurant", labelKey: "nav.inventory", href: "/inventory", icon: Package, permission: "inventory.manage" },
  { group: "restaurant", labelKey: "nav.delivery", href: "/delivery", icon: Truck, permission: "delivery.manage" },
  { group: "business", labelKey: "nav.team", href: "/team", icon: Users, permission: "staff.manage" },
  { group: "business", labelKey: "nav.accounting", href: "/accounting", icon: Landmark, permission: "accounting.manage" },
  { group: "business", labelKey: "nav.reports", href: "/reports", icon: BarChart3, permission: "reports.access" },
  { group: "business", labelKey: "nav.marketing", href: "/marketing", icon: Megaphone, permission: "marketing.manage" },
  { group: "business", labelKey: "nav.operations", href: "/operations", icon: Wrench, permission: "operations.manage" },
  { group: "business", labelKey: "nav.attendance", href: "/attendance", icon: Clock },
  { group: "business", labelKey: "nav.settings", href: "/settings", icon: Settings, permission: "settings.manage" },
];
