import { CalendarPlus, ChefHat, LayoutGrid, ShoppingCart, UtensilsCrossed } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { DASHBOARD_QUICK_ACTIONS } from "@/lib/dashboard-actions";

const ICONS = {
  order: ShoppingCart,
  tables: LayoutGrid,
  reservation: CalendarPlus,
  kitchen: ChefHat,
  menu: UtensilsCrossed,
} as const;

// One-tap jumps into the flows staff reach for most during service — sits
// right under the header so it's the first thing visible, not buried below
// the stat cards.
export function QuickActions() {
  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="Operational shortcuts">
      <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#66736e] dark:text-[#c7d3cd]">Quick actions</span>
      {DASHBOARD_QUICK_ACTIONS.map((action) => {
        const Icon = ICONS[action.icon];
        return (
        <Button
          key={action.href}
          variant="outline"
          size="sm"
          className="min-h-11 border-[#d8ddd6] bg-[#fbfaf5] px-3 text-[#183b35] hover:border-[#11795f]/45 hover:bg-[#11795f]/8 hover:text-[#102521] dark:border-[#31534a] dark:bg-[#102521]/60 dark:text-[#fbfaf5] dark:hover:bg-[#b8df5b]/10"
          render={<Link href={action.href} />}
        >
          <Icon className="h-4 w-4 text-[#11795f] dark:text-[#b8df5b]" />
          {action.label}
        </Button>
        );
      })}
    </div>
  );
}
