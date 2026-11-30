"use client";

import type { TaxProfileCreateDto } from "@nodedr-restaurant/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { DisplayBranch, DisplayRestaurant } from "@/hooks/use-settings";

export interface FinancialProfileVersion {
  id: string;
  branchId: string;
  version: number;
  country: string;
  currency: string;
  locale: string;
  timezone: string;
  taxRegime: string;
  taxMode: "INCLUSIVE" | "EXCLUSIVE";
  taxRegistered: boolean;
  taxIdentifierType: "ABN" | "GSTIN" | "OTHER" | null;
  taxIdentifier: string | null;
  supplierLegalName: string | null;
  supplierTradingName: string | null;
  standardTaxRate: string | number | null;
  issuancePolicy: "ON_SUPPLY" | "ON_FINAL_SETTLEMENT" | "MANUAL_AUTHORIZED";
  cashRoundingEnabled: boolean;
  cashRoundingIncrement: string | number | null;
  effectiveAt: string;
  retiredAt: string | null;
  createdAt: string;
}

export interface FinancialProfileCurrentState {
  profile: FinancialProfileVersion | null;
  revision: number;
}

export function useTaxProfiles(branchId: string | null) {
  const queryClient = useQueryClient();
  const key = ["tax-profiles", branchId] as const;
  const current = useQuery({
    queryKey: [...key, "current"],
    queryFn: () => api.get<FinancialProfileCurrentState>(`/tax-profiles/current-state?branchId=${branchId}`),
    enabled: !!branchId,
    retry: false,
  });
  const history = useQuery({
    queryKey: [...key, "versions"],
    queryFn: () => api.get<FinancialProfileVersion[]>(`/tax-profiles/versions?branchId=${branchId}`),
    enabled: !!branchId,
    retry: false,
  });
  const create = useMutation({
    mutationFn: ({ targetBranchId, dto }: { targetBranchId: string; dto: TaxProfileCreateDto }) => {
      return api.post<FinancialProfileVersion>(`/tax-profiles/versions?branchId=${targetBranchId}`, dto);
    },
    retry: false,
  });

  const refresh = async (targetBranchId: string): Promise<void> => {
    await Promise.all([
      queryClient.cancelQueries({ queryKey: ["tax-profiles", targetBranchId] }),
      queryClient.cancelQueries({ queryKey: ["settings", targetBranchId] }),
    ]);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["tax-profiles", targetBranchId], refetchType: "none" }),
      queryClient.invalidateQueries({ queryKey: ["settings", targetBranchId], refetchType: "none" }),
    ]);
    const [state, versions, settings, displaySettings] = await Promise.all([
      api.get<FinancialProfileCurrentState>(`/tax-profiles/current-state?branchId=${targetBranchId}`),
      api.get<FinancialProfileVersion[]>(`/tax-profiles/versions?branchId=${targetBranchId}`),
      api.get<{ restaurant: unknown; branch: unknown }>(`/settings?branchId=${targetBranchId}`),
      api.get<{ restaurant: DisplayRestaurant; branch: DisplayBranch }>(`/settings/display?branchId=${targetBranchId}`),
    ]);
    queryClient.setQueryData(["tax-profiles", targetBranchId, "current"], state);
    queryClient.setQueryData(["tax-profiles", targetBranchId, "versions"], versions);
    queryClient.setQueryData(["settings", targetBranchId], settings);
    queryClient.setQueryData(["settings", targetBranchId, "display"], displaySettings);
  };

  return { current, history, create, refresh };
}
