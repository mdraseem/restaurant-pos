"use client";

import type {
  BranchSettingsDto,
  RestaurantSettingsDto,
  TaxMode,
  TaxRegime,
} from "@nodedr-restaurant/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export interface RestaurantSettings {
  id: string;
  name: string;
  legalName: string | null;
  logoUrl: string | null;
  currency: string;
  timezone: string;
  defaultCountry: string | null;
  upiVpa: string | null;
  upiPayeeName: string | null;
  loyaltyPointValue: string;
  loyaltyEarnPerCurrency: number;
  referralEnabled: boolean;
  referralSharerPoints: number;
  referralReferredPoints: number;
  referralMinPurchase: string;
  onlineMinOrderAmount: string;
  maxManualDiscountPercent: string;
  requireDiscountReason: boolean;
}

export interface BranchSettings {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  gstNumber: string | null;
  country: string;
  taxRegime: TaxRegime;
  taxMode: TaxMode;
  taxLabel: string | null;
  taxId: string | null;
  defaultTaxRatePercent?: string | null;
  financialProfile?: {
    country: string;
    currency: string;
    locale: string;
    timezone: string;
    taxRegime: string;
    taxMode: TaxMode;
    taxLabel: string;
  } | null;
  autoConfirmOrders: boolean;
  autoConfirmReservations: boolean;
  kioskToken: string | null;
  kioskDineInEnabled: boolean;
  kioskTakeawayEnabled: boolean;
  printerPaperWidthMm: 58 | 80;
  printerCodepage: "CP437" | "CP850" | "CP858" | "CP1252";
  printerColumns: number | null;
  printerConnection: "USB" | "NETWORK";
  printerHost: string | null;
  printerPort: number;
}

export function useSettings(branchId: string | null) {
  return useQuery({
    queryKey: ["settings", branchId],
    queryFn: () =>
      api.get<{ restaurant: RestaurantSettings; branch: BranchSettings }>(
        `/settings?branchId=${branchId}`,
      ),
    enabled: !!branchId,
  });
}

// The slice every signed-in role may read. Used by the app shell, checkout and
// menu dialogs; the full useSettings (settings.manage only) stays for the
// Settings screens.
export type DisplayRestaurant = Pick<
  RestaurantSettings,
  | "id" | "name" | "legalName" | "logoUrl" | "currency" | "timezone"
  | "defaultCountry"
  | "upiVpa" | "upiPayeeName" | "loyaltyPointValue" | "loyaltyEarnPerCurrency" | "referralEnabled" | "referralSharerPoints" | "referralReferredPoints" | "referralMinPurchase" | "onlineMinOrderAmount"
  | "maxManualDiscountPercent" | "requireDiscountReason"
>;
export type DisplayBranch = Pick<
  BranchSettings,
  "id" | "name" | "address" | "phone" | "gstNumber" | "country" | "taxRegime" | "taxMode" | "taxLabel" | "taxId" | "defaultTaxRatePercent" | "financialProfile"
>;

export function useDisplaySettings(branchId: string | null) {
  return useQuery({
    queryKey: ["settings", branchId, "display"],
    queryFn: () =>
      api.get<{ restaurant: DisplayRestaurant; branch: DisplayBranch }>(
        `/settings/display?branchId=${branchId}`,
      ),
    enabled: !!branchId,
  });
}

export function useUpdateRestaurantSettings(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (dto: RestaurantSettingsDto) => api.patch("/settings/restaurant", dto),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["settings", branchId] }),
  });
}

export function useUploadRestaurantLogo() {
  return useMutation({
    mutationFn: (file: File) => api.upload<{ url: string }>("/settings/restaurant/logo", file),
  });
}

export function useUpdateBranchSettings(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (dto: BranchSettingsDto) =>
      api.patch(`/settings/branch?branchId=${branchId}`, dto),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["settings", branchId] }),
  });
}

export function useSetKiosk(branchId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: "enable" | "rotate" | "disable") =>
      api.post<{ kioskToken: string | null }>(`/settings/kiosk/${action}?branchId=${branchId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["settings", branchId] }),
  });
}

export interface PosTerminal {
  id: string; identifier: string; branchId: string; displayName: string;
  defaultCashDrawerId: string | null; isActive: boolean;
  defaultCashDrawer: { id: string; name: string; isActive: boolean } | null;
}
export function usePosTerminals(branchId: string | null) {
  const queryClient = useQueryClient();
  const key = ["settings", "terminals", branchId];
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  return {
    query: useQuery({ queryKey: key, queryFn: () => api.get<PosTerminal[]>(`/settings/terminals?branchId=${branchId}`), enabled: !!branchId }),
    create: useMutation({ mutationFn: (dto: { identifier: string; displayName: string; defaultCashDrawerId?: string | null; isActive?: boolean }) => api.post(`/settings/terminals?branchId=${branchId}`, dto), onSuccess: refresh }),
    update: useMutation({ mutationFn: ({ id, ...dto }: { id: string; displayName?: string; defaultCashDrawerId?: string | null; isActive?: boolean }) => api.patch(`/settings/terminals/${id}?branchId=${branchId}`, dto), onSuccess: refresh }),
  };
}

export interface TerminalEnrollment { id: string; workstationLabel: string | null; issuedAt: string; revokedAt: string | null; lastUsedAt: string | null; }
export function useTerminalEnrollments(branchId: string | null, terminalId: string | null) {
  const queryClient = useQueryClient();
  const key = ["settings", "terminal-enrollments", branchId, terminalId];
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  return {
    query: useQuery({ queryKey: key, queryFn: () => api.get<TerminalEnrollment[]>(`/settings/terminals/${terminalId}/enrollments?branchId=${branchId}`), enabled: !!branchId && !!terminalId }),
    create: useMutation({ mutationFn: (dto: { workstationLabel?: string }) => api.post<{ id: string; credential: string; issuedAt: string }>(`/settings/terminals/${terminalId}/enrollments?branchId=${branchId}`, dto), onSuccess: refresh }),
    revoke: useMutation({ mutationFn: (id: string) => api.patch(`/settings/terminal-enrollments/${id}/revoke?branchId=${branchId}`, {}), onSuccess: refresh }),
  };
}

export interface WorkstationTerminal { status: "ACTIVE"; terminal: { id: string; identifier: string; displayName: string; branchId: string; defaultCashDrawer: { id: string; name: string; isActive: boolean } | null }; }
export function useWorkstationTerminal() {
  const queryClient = useQueryClient(); const key = ["workstation-terminal"];
  return {
    query: useQuery({ queryKey: key, queryFn: () => api.get<WorkstationTerminal>("/settings/terminal-session"), retry: false }),
    activate: useMutation({ mutationFn: (credential: string) => api.post<{ ok: true }>("/settings/terminal-session/activate", { credential }), onSuccess: () => queryClient.invalidateQueries({ queryKey: key }) }),
    deactivate: useMutation({ mutationFn: () => api.post<{ ok: true }>("/settings/terminal-session/deactivate"), onSuccess: () => queryClient.removeQueries({ queryKey: key }) }),
  };
}
