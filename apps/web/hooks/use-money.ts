"use client";

import { createContext, createElement, useCallback, useContext, useMemo } from "react";
import { useBranch } from "@/hooks/use-branch";
import { useDisplaySettings } from "@/hooks/use-settings";
import { formatMoney, type MoneyFormatContext } from "@/lib/format";

const MoneyContext = createContext<MoneyFormatContext | null>(null);

export function MoneyProvider({ children }: { children: React.ReactNode }) {
  const { branchId } = useBranch();
  const { data } = useDisplaySettings(branchId);
  const context = useMemo<MoneyFormatContext | null>(() => {
    if (!data) return null;
    return {
      currency: data.branch.financialProfile?.currency ?? data.restaurant.currency,
      locale: data.branch.financialProfile?.locale,
      country: data.branch.financialProfile?.country ?? data.restaurant.defaultCountry ?? data.branch.country,
    };
  }, [data]);

  if (!context) return createElement("div", { className: "flex min-h-screen items-center justify-center bg-background" });

  return createElement(MoneyContext.Provider, { value: context }, children);
}

/** Current branch financial context for live operational amounts. */
export function useMoneyContext(): MoneyFormatContext {
  const context = useContext(MoneyContext);
  if (!context) throw new Error("useMoneyContext must be used within a ready MoneyProvider");
  return context;
}

/** Formats live branch amounts using the authoritative financial profile. */
export function useMoney() {
  const context = useMoneyContext();
  return useCallback((value: number | string) => formatMoney(value, context), [context]);
}
