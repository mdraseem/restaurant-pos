"use client";

import type { SessionUser } from "@nodedr-restaurant/types";
import { Menu } from "lucide-react";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { EntityDialogHost } from "@/components/layout/entity-dialog-host";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { useBranch } from "@/hooks/use-branch";
import { useDisplaySettings } from "@/hooks/use-settings";
import { useI18n } from "@/lib/i18n/context";
import { BrandFooter } from "./brand-footer";
import { BranchSwitcher } from "./branch-switcher";
import { LanguageSwitcher } from "./language-switcher";
import { Logo } from "./logo";
import { MobileBottomNav } from "./mobile-bottom-nav";
import { NAV_ITEMS } from "./nav-items";
import { SidebarNav } from "./sidebar-nav";
import { UserMenu } from "./user-menu";

// Product and restaurant identity are intentionally separate: Kitchnlive
// anchors navigation, while the restaurant/branch remains the operational
// context directly above the branch switcher.
function RestaurantIdentity() {
  const { branchId } = useBranch();
  const { data } = useDisplaySettings(branchId);
  const restaurant = data?.restaurant;

  if (!restaurant?.name) return null;

  return (
    <div className="flex min-w-0 items-center gap-2 px-1 pb-3">
      {/* eslint-disable-next-line @next/next/no-img-element -- uploaded asset served from the backend, not a Next-optimizable remote source */}
      {restaurant.logoUrl ? (
        <img
          src={restaurant.logoUrl}
          alt={restaurant.name}
          className="h-8 w-8 shrink-0 rounded-lg object-contain"
        />
      ) : null}
      <span className="block truncate font-[family-name:var(--kitchnlive-font-sans)] text-sm font-semibold tracking-tight text-sidebar-foreground">
        {restaurant.name}
      </span>
    </div>
  );
}

export function AppShell({
  user,
  children,
}: {
  user?: SessionUser;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname();
  const { t } = useI18n();
  const currentItem = NAV_ITEMS.find((item) => pathname?.startsWith(item.href));
  const pageLabel = currentItem ? t(currentItem.labelKey) : "Kitchnlive POS";

  return (
    <div className="kitchnlive-shell flex min-h-screen bg-[var(--kitchnlive-paper)] text-foreground dark:bg-[var(--kitchnlive-ink)]">
      {/* Desktop sidebar */}
      <aside className="hidden w-[17rem] shrink-0 flex-col border-r border-sidebar-border bg-sidebar lg:flex">
        <div className="flex h-[84px] items-center border-b border-sidebar-border px-5">
          <Logo
            variant="horizontal"
            size={36}
            className="max-w-full dark:brightness-0 dark:invert"
          />
        </div>
        <div className="border-b border-sidebar-border px-3 py-4">
          <RestaurantIdentity />
          <p className="px-1 pb-2 font-[family-name:var(--kitchnlive-font-sans)] text-[10px] font-bold tracking-[0.12em] text-sidebar-foreground/50 uppercase">
            Active branch
          </p>
          <BranchSwitcher />
        </div>
        <div className="flex-1 overflow-y-auto py-5">
          <SidebarNav user={user} />
        </div>
        <BrandFooter />
      </aside>

      {/* Mobile drawer */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-72 border-sidebar-border bg-sidebar p-0">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <div className="flex h-[84px] items-center border-b border-sidebar-border px-5">
            <Logo
              variant="horizontal"
              size={36}
              className="max-w-full dark:brightness-0 dark:invert"
            />
          </div>
          <div className="border-b border-sidebar-border px-3 py-4">
            <RestaurantIdentity />
            <p className="px-1 pb-2 font-[family-name:var(--kitchnlive-font-sans)] text-[10px] font-bold tracking-[0.12em] text-sidebar-foreground/50 uppercase">
              Active branch
            </p>
            <BranchSwitcher />
          </div>
          <div className="flex-1 overflow-y-auto py-5">
            <SidebarNav user={user} onNavigate={() => setMobileOpen(false)} />
          </div>
          <BrandFooter />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-[76px] shrink-0 items-center justify-between border-b border-[var(--kitchnlive-border)] bg-[color:color-mix(in_srgb,var(--kitchnlive-cream),white_52%)] px-4 sm:px-6 dark:border-white/10 dark:bg-[color:color-mix(in_srgb,var(--kitchnlive-ink),black_8%)]">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="flex h-11 w-11 items-center justify-center rounded-[var(--kitchnlive-radius-sm)] text-[var(--kitchnlive-ink)] hover:bg-[var(--kitchnlive-paper)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kitchnlive-green)] dark:text-[var(--kitchnlive-cream)] dark:hover:bg-white/10 lg:hidden"
            aria-label="Open navigation"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="min-w-0 lg:flex lg:flex-col">
            <span className="hidden font-[family-name:var(--kitchnlive-font-sans)] text-[10px] font-bold tracking-[0.12em] text-[var(--kitchnlive-muted)] uppercase lg:block">
              Restaurant operations
            </span>
            <span className="block truncate font-[family-name:var(--kitchnlive-font-sans)] text-base font-semibold tracking-tight text-[var(--kitchnlive-ink)] dark:text-[var(--kitchnlive-cream)] lg:text-lg">
              {pageLabel}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <LanguageSwitcher compact />
            <NotificationBell />
            <UserMenu user={user} />
          </div>
        </header>
        <main className="flex-1 overflow-y-auto p-4 pb-24 sm:p-6 sm:pb-24 lg:p-8">{children}</main>
        <EntityDialogHost />
      </div>
      <MobileBottomNav user={user} onMore={() => setMobileOpen(true)} />
    </div>
  );
}
