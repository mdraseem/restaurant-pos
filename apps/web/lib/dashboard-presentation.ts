import type { DashboardSummary } from "@/hooks/use-dashboard";

/**
 * Presentation-only helpers for the operational dashboard. Keeping these
 * derivations pure means the UI cannot accidentally turn a failed request
 * into a convincing-looking set of zeroes.
 */
export function dashboardDataState({
  hasBranch,
  isLoading,
  isError,
  hasData,
}: {
  hasBranch: boolean;
  isLoading: boolean;
  isError: boolean;
  hasData: boolean;
}): "loading" | "error" | "empty" | "ready" {
  if (!hasBranch) return "empty";
  if (hasData) return "ready";
  if (isError) return "error";
  return isLoading ? "loading" : "empty";
}

export function kitchenQueueTotal(queue: DashboardSummary["kitchenQueue"]) {
  return queue.new + queue.accepted + queue.preparing;
}

export function tableTotal(tables: DashboardSummary["tables"]) {
  return tables.available + tables.occupied + tables.reserved + tables.cleaning + tables.outOfService;
}

/** Role-gated API fields are deliberately omitted rather than represented as zero. */
export function optionalAttentionMetrics(summary: DashboardSummary) {
  return [
    summary.lowStock === null ? null : { id: "low-stock", label: "Low stock", value: summary.lowStock },
    summary.customers === null ? null : { id: "customers", label: "Customers", value: summary.customers },
    summary.employees === null ? null : { id: "employees", label: "Team members", value: summary.employees },
    summary.unpaidPayrollRuns === null
      ? null
      : { id: "payroll", label: "Payroll to pay", value: summary.unpaidPayrollRuns },
  ].filter((metric): metric is { id: string; label: string; value: number } => metric !== null);
}
