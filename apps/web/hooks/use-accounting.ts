"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export interface ExpenseRow {
  id: string;
  spentOn: string;
  category: string;
  amount: string;
  note: string | null;
  paidFromCash: boolean;
}
export interface ClosingPreview {
  businessDate: string;
  openingFloat: number;
  cashSales: number;
  cashExpenses: number;
  expectedCash: number;
}
export interface ClosingRow {
  id: string;
  businessDate: string;
  expectedCash: string;
  countedCash: string;
  variance: string;
  note: string | null;
}
export interface ProfitLoss {
  orders: number;
  grossCollected: number;
  taxCollected: number;
  refunds: number;
  netSales: number;
  expenses: { category: string; amount: number }[];
  totalExpenses: number;
  payrollCost: number;
  netProfit: number;
}
export interface GstReport {
  orders: number;
  rows: { ratePercent: number; taxableValue: number; tax: number; total: number }[];
  totalTaxable: number;
  totalTax: number;
}
export interface BranchRow {
  branchId: string;
  name: string;
  orders: number;
  sales: number;
  openOrders: number;
  lowStockItems: number;
  inventoryValue: number;
}
export interface CashShiftSummary {
  id: string; drawerId: string; status: "OPEN" | "CLOSED"; openingFloat: string; openedAt: string;
  closedAt: string | null; countedCash: string | null; expectedCash: string | null; variance: string | null;
}
export interface CashDrawerRow {
  id: string; name: string; terminalLabel: string | null; activeShift: CashShiftSummary | null; recentClosedShift: CashShiftSummary | null;
}
export interface CashShiftDetail extends CashShiftSummary {
  drawer: { id: string; name: string; terminalLabel: string | null };
  movements: { id: string; type: "PAID_IN" | "PAID_OUT" | "CASH_DROP"; amount: string; reason: string; createdAt: string }[];
  reconciliation: Record<string, number>;
}

const q = (b: string | null) => `branchId=${b}`;

export function useExpenses(branchId: string | null, from: string, to: string) {
  return useQuery({
    queryKey: ["acct", "expenses", branchId, from, to],
    queryFn: () => api.get<ExpenseRow[]>(`/accounting/expenses?${q(branchId)}&from=${from}&to=${to}`),
    enabled: !!branchId,
  });
}
export function useClosingPreview(branchId: string | null, date: string, openingFloat: number) {
  return useQuery({
    queryKey: ["acct", "preview", branchId, date, openingFloat],
    queryFn: () =>
      api.get<ClosingPreview>(`/accounting/closing/preview?${q(branchId)}&date=${date}&openingFloat=${openingFloat}`),
    enabled: !!branchId,
  });
}
export function useClosings(branchId: string | null) {
  return useQuery({
    queryKey: ["acct", "closings", branchId],
    queryFn: () => api.get<ClosingRow[]>(`/accounting/closing?${q(branchId)}`),
    enabled: !!branchId,
  });
}
export function useProfitLoss(branchId: string | null, from: string, to: string) {
  return useQuery({
    queryKey: ["acct", "pnl", branchId, from, to],
    queryFn: () => api.get<ProfitLoss>(`/accounting/profit-loss?${q(branchId)}&from=${from}&to=${to}`),
    enabled: !!branchId,
  });
}
export function useGst(branchId: string | null, from: string, to: string) {
  return useQuery({
    queryKey: ["acct", "gst", branchId, from, to],
    queryFn: () => api.get<GstReport>(`/accounting/gst?${q(branchId)}&from=${from}&to=${to}`),
    enabled: !!branchId,
  });
}
export function useBranchOverview(from: string, to: string) {
  return useQuery({
    queryKey: ["acct", "branches", from, to],
    queryFn: () => api.get<BranchRow[]>(`/accounting/branches?from=${from}&to=${to}`),
  });
}
export function useCashDrawers(branchId: string | null) {
  return useQuery({ queryKey: ["cash-shifts", "drawers", branchId], queryFn: () => api.get<CashDrawerRow[]>(`/cash-shifts/drawers?${q(branchId)}`), enabled: !!branchId });
}
export function useCashShift(branchId: string | null, shiftId: string | null) {
  return useQuery({ queryKey: ["cash-shifts", branchId, shiftId], queryFn: () => api.get<CashShiftDetail>(`/cash-shifts/${shiftId}?${q(branchId)}`), enabled: !!branchId && !!shiftId });
}
export function useCashShiftActions(branchId: string | null) {
  const qc = useQueryClient();
  const done = () => { qc.invalidateQueries({ queryKey: ["cash-shifts"] }); qc.invalidateQueries({ queryKey: ["acct"] }); };
  return {
    createDrawer: useMutation({ mutationFn: (dto: { name: string; terminalLabel?: string }) => api.post<{ id: string }>(`/cash-shifts/drawers?${q(branchId)}`, dto), onSuccess: done }),
    openShift: useMutation({ mutationFn: (dto: { drawerId: string; openingFloat: number }) => api.post(`/cash-shifts/open?${q(branchId)}`, dto), onSuccess: done }),
    addMovement: useMutation({ mutationFn: ({ shiftId, ...dto }: { shiftId: string; type: "PAID_IN" | "PAID_OUT" | "CASH_DROP"; amount: number; reason: string; requestId: string }) => api.post(`/cash-shifts/${shiftId}/movements?${q(branchId)}`, dto), onSuccess: done }),
    closeShift: useMutation({ mutationFn: ({ shiftId, countedCash }: { shiftId: string; countedCash: number }) => api.post(`/cash-shifts/${shiftId}/close?${q(branchId)}`, { countedCash }), onSuccess: done }),
  };
}

export function useAccountingActions(branchId: string | null) {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ["acct"] });
  return {
    addExpense: useMutation({
      mutationFn: (dto: { spentOn: string; category: string; amount: number; note?: string; paidFromCash: boolean }) =>
        api.post(`/accounting/expenses?${q(branchId)}`, dto),
      onSuccess: done,
    }),
    deleteExpense: useMutation({
      mutationFn: (id: string) => api.delete(`/accounting/expenses/${id}?${q(branchId)}`),
      onSuccess: done,
    }),
    closeDay: useMutation({
      mutationFn: (dto: { businessDate: string; openingFloat: number; countedCash: number; note?: string }) =>
        api.post(`/accounting/closing?${q(branchId)}`, dto),
      onSuccess: done,
    }),
  };
}
