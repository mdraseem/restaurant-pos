import type { TableStatusDto } from "@nodedr-restaurant/types";

export const TABLE_STATUS_LABEL: Record<TableStatusDto, string> = {
  AVAILABLE: "Available",
  OCCUPIED: "Occupied",
  RESERVED: "Reserved",
  CLEANING: "Cleaning",
  OUT_OF_SERVICE: "Out of service",
};

export function getTableStatusPresentation(status: TableStatusDto) {
  return { label: TABLE_STATUS_LABEL[status], isServiceActive: status === "OCCUPIED" || status === "RESERVED" };
}

export function getSelectedTable<T extends { id: string }>(tables: readonly T[], selectedTableId: string | null) {
  return tables.find((table) => table.id === selectedTableId) ?? null;
}

export function getTableActionAvailability(status: TableStatusDto) {
  return {
    canAddRound: status === "OCCUPIED",
    canBill: status === "OCCUPIED",
    canMerge: status === "OCCUPIED",
    canStartOrder: status === "AVAILABLE" || status === "RESERVED",
  };
}
