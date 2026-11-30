export type OperationalSyncEvent =
  | "ORDER_CREATED"
  | "ORDER_ITEMS_CHANGED"
  | "ORDER_SETTLED"
  | "ORDER_CANCELLED"
  | "ORDER_CHANGED"
  | "TABLE_STATUS_CHANGED";

type QueryKey = readonly string[];

export type OperationalRefreshState = "READY" | "STALE_DATA" | "INITIAL_ERROR";

export function getOperationalRefreshState(
  hasConfirmedData: boolean,
  isError: boolean,
): OperationalRefreshState {
  if (!isError) return "READY";
  return hasConfirmedData ? "STALE_DATA" : "INITIAL_ERROR";
}

export function getOperationalInvalidationKeys(
  branchId: string | null,
  event: OperationalSyncEvent,
): QueryKey[] {
  const tableAndOrders: QueryKey[] = [["orders"], ["floors", branchId ?? ""]];

  switch (event) {
    case "ORDER_CREATED":
    case "ORDER_SETTLED":
      return [...tableAndOrders, ["dashboard", "summary", branchId ?? ""]];
    case "ORDER_ITEMS_CHANGED":
      return tableAndOrders;
    case "ORDER_CANCELLED":
    case "ORDER_CHANGED":
      return [...tableAndOrders, ["kds"], ["dashboard"]];
    case "TABLE_STATUS_CHANGED":
      return tableAndOrders;
  }
}
