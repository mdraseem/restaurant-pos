"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { QueryError } from "@/components/ui/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import { ResponsiveTabs } from "@/components/ui/nav-picker";
import { useCategories, useMenuItems, type MenuItem } from "@/hooks/use-menu";
import { useMoney } from "@/hooks/use-money";
import { cn } from "@/lib/utils";

export function ProductGrid({
  branchId,
  onSelect,
}: {
  branchId: string | null;
  onSelect: (item: MenuItem) => void;
}) {
  const formatCurrency = useMoney();
  const { data: categories } = useCategories(branchId);
  const [activeCategoryId, setActiveCategoryId] = useState<string | undefined>(undefined);
  const [search, setSearch] = useState("");
  const { data: items, isLoading, isError, error, refetch, isFetching } = useMenuItems(branchId, activeCategoryId);

  const filtered = items?.filter((i) => i.name.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="flex h-full flex-col gap-4">
      <Input
        placeholder="Search menu…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="h-12 border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-cream)]/70 text-[var(--kitchnlive-ink)] placeholder:text-[var(--kitchnlive-muted)] focus-visible:ring-[var(--kitchnlive-green)] dark:border-[#31534a] dark:bg-[#183b35]/70 dark:text-[var(--kitchnlive-cream)]"
      />

      {categories && categories.length > 0 && (
        <ResponsiveTabs
          mobileOnly
          className="lg:hidden"
          label="Category"
          value={activeCategoryId ?? "all"}
          onChange={(id) => setActiveCategoryId(id === "all" ? undefined : id)}
          desktopListClassName="justify-start lg:h-auto lg:flex-wrap"
          items={[{ id: "all", label: "All" }, ...categories.map((c) => ({ id: c.id, label: c.name, hint: `${c._count.items} items` }))]}
        />
      )}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row lg:gap-5">
      {categories && categories.length > 0 && (
        <nav
          aria-label="Category"
          className="hidden w-52 shrink-0 flex-col gap-1 overflow-y-auto border-r border-[var(--kitchnlive-border)] pr-3 lg:flex dark:border-[#31534a] xl:w-60"
        >
          {[{ id: undefined as string | undefined, name: "All", count: undefined as number | undefined }, ...categories.map((c) => ({ id: c.id as string | undefined, name: c.name, count: c._count.items as number | undefined }))].map((c) => {
            const active = c.id === activeCategoryId;
            return (
              <button
                key={c.id ?? "all"}
                type="button"
                aria-current={active ? "true" : undefined}
                onClick={() => setActiveCategoryId(c.id)}
                className={cn(
                  "flex min-h-11 items-center justify-between gap-2 rounded-[var(--kitchnlive-radius-sm)] px-3 py-2 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--kitchnlive-green)]",
                  active
                    ? "bg-[var(--kitchnlive-green)] font-semibold text-[var(--kitchnlive-cream)] shadow-sm"
                    : "font-medium text-[var(--kitchnlive-ink)] hover:bg-[var(--kitchnlive-paper)] dark:text-[var(--kitchnlive-cream)] dark:hover:bg-[#183b35]",
                )}
              >
                <span className="min-w-0 [overflow-wrap:anywhere] leading-tight" title={c.name}>
                  {c.name}
                </span>
                {c.count !== undefined && (
                  <span className={cn("shrink-0 text-xs tabular-nums", active ? "opacity-80" : "text-muted-foreground")}>
                    {c.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {isError && !items ? (
        <QueryError error={error} what="the menu" onRetry={() => void refetch()} retrying={isFetching} />
      ) : (
      <div className="grid flex-1 auto-rows-min grid-cols-2 gap-3 overflow-y-auto pb-4 sm:grid-cols-3 lg:grid-cols-3 lg:gap-4 xl:grid-cols-4 2xl:grid-cols-5">
        {isLoading &&
          Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-28 rounded-2xl" />)}
        {filtered?.map((item) => (
          <button
            key={item.id}
            type="button"
            title={item.name}
            onClick={() => onSelect(item)}
            className="flex min-h-28 min-w-0 flex-col items-start gap-2 rounded-[var(--kitchnlive-radius)] border border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-cream)] p-3 text-left sm:p-4 shadow-sm transition-all hover:-translate-y-0.5 hover:border-[var(--kitchnlive-green)]/50 hover:shadow-[0_10px_24px_rgb(16_37_33_/_10%)] active:scale-[0.97] active:translate-y-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--kitchnlive-green)] dark:border-[#31534a] dark:bg-[#183b35] lg:min-h-32 lg:justify-between lg:p-4"
          >
            <span
              className={`h-2.5 w-2.5 rounded-full ${item.isVeg ? "bg-success" : "bg-destructive"}`}
            />
            <span className="line-clamp-3 w-full min-w-0 [overflow-wrap:anywhere] text-sm font-semibold leading-tight text-[var(--kitchnlive-ink)] dark:text-[var(--kitchnlive-cream)] lg:text-[15px]">
              {item.name}
            </span>
            <span className="flex w-full items-baseline justify-between gap-2">
              <span className="text-sm font-semibold tabular-nums text-[var(--kitchnlive-green)] dark:text-[var(--kitchnlive-lime)] lg:text-base">
                {formatCurrency(item.price)}
              </span>
              {item.halfPrice != null && (
                <span className="hidden text-[11px] tabular-nums text-muted-foreground lg:inline">
                  Half {formatCurrency(item.halfPrice)}
                </span>
              )}
            </span>
          </button>
        ))}
        {filtered?.length === 0 && !isLoading && (
          <p className="col-span-full py-10 text-center text-sm text-muted-foreground">
            {search ? <>No items match &quot;{search}&quot;</> : "No items in this category yet"}
          </p>
        )}
      </div>
      )}
      </div>
      </div>
    </div>
  );
}
