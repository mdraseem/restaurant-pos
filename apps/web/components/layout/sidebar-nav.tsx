"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { SessionUser } from "@nodedr-restaurant/types";
import { hasPermission } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/context";
import { useNavBadges } from "@/hooks/use-nav-badges";
import { groupNavigationItems } from "@/lib/shell-navigation";
import { NavDot } from "./nav-dot";
import { NAV_ITEMS } from "./nav-items";

export function SidebarNav({
  user,
  onNavigate,
}: {
  user?: SessionUser;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const { t } = useI18n();
  const badges = useNavBadges();

  const allowedItems = NAV_ITEMS.filter(
    (item) => !item.permission || hasPermission(user, item.permission),
  );

  return (
    <nav aria-label="Application" className="flex flex-col gap-5 px-3 pb-4">
      {groupNavigationItems(allowedItems).map((group) => (
        <div key={group.id} className="flex flex-col gap-1">
          <p className="px-3 pb-1 font-[family-name:var(--kitchnlive-font-sans)] text-[10px] font-bold tracking-[0.12em] text-sidebar-foreground/45 uppercase">
            {group.label}
          </p>
          {group.items.map((item) => {
            const isActive = pathname?.startsWith(item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "group flex min-h-11 items-center gap-3 rounded-xl border border-transparent px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kitchnlive-lime)]",
                  isActive
                    ? "border-[color:color-mix(in_srgb,var(--kitchnlive-green),transparent_65%)] bg-sidebar-accent text-sidebar-accent-foreground shadow-sm"
                    : "text-sidebar-foreground/72 hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground",
                )}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={isActive ? 2.35 : 2} />
                <span className="truncate">{t(item.labelKey)}</span>
                {badges.nav[item.href] && !isActive ? <NavDot /> : null}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
