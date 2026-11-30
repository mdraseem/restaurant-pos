import type { SceneTableStatusFilter } from "@/components/restaurant-scene/scene-layout";

export type FloorCommandMode = "2d" | "3d";
export type FloorCommandContext = {
  floorId: string | null;
  tableId: string | null;
  mode: FloorCommandMode;
  statusFilter: SceneTableStatusFilter;
};

const DEFAULT_CONTEXT: FloorCommandContext = { floorId: null, tableId: null, mode: "3d", statusFilter: "ALL" };

function validMode(value: string | null): value is FloorCommandMode { return value === "2d" || value === "3d"; }
function validFilter(value: string | null): value is SceneTableStatusFilter { return value === "ALL" || value === "AVAILABLE" || value === "OCCUPIED" || value === "RESERVED"; }
function optionalId(value: string | null) { return value && value.trim() ? value : null; }

export function getFloorCommandContext(params: Pick<URLSearchParams, "get">): FloorCommandContext {
  const mode = params.get("mode");
  const statusFilter = params.get("statusFilter");
  return {
    floorId: optionalId(params.get("floorId")),
    tableId: optionalId(params.get("tableId")),
    mode: validMode(mode) ? mode : DEFAULT_CONTEXT.mode,
    statusFilter: validFilter(statusFilter) ? statusFilter : DEFAULT_CONTEXT.statusFilter,
  };
}

export function getFloorCommandHref(context: FloorCommandContext) {
  const params = new URLSearchParams({ mode: context.mode, statusFilter: context.statusFilter });
  if (context.floorId) params.set("floorId", context.floorId);
  if (context.tableId) params.set("tableId", context.tableId);
  return `/scene-preview?${params.toString()}`;
}

export function getTableManagementHref(context: FloorCommandContext) {
  const params = new URLSearchParams();
  if (context.floorId) params.set("floorId", context.floorId);
  if (context.tableId) params.set("tableId", context.tableId);
  params.set("returnTo", getFloorCommandHref(context));
  return `/tables?${params.toString()}`;
}

/** Only a local, validated Floor Command path may become a return destination. */
export function getSafeFloorCommandReturnHref(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value, "https://kitchnlive.local");
    if (url.origin !== "https://kitchnlive.local" || url.pathname !== "/scene-preview") return null;
    return getFloorCommandHref(getFloorCommandContext(url.searchParams));
  } catch {
    return null;
  }
}
