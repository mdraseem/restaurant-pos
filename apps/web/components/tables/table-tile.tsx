"use client";

import type { TableStatusDto } from "@nodedr-restaurant/types";
import { Users } from "lucide-react";
import type { RestaurantTable } from "@/hooks/use-tables";
import { cn } from "@/lib/utils";
import { ElapsedTimer } from "./elapsed-timer";
import { TableShapeIcon } from "./table-shape-icon";

const STATUS_STYLES: Record<TableStatusDto, string> = {
  AVAILABLE: "border-[var(--kitchnlive-green)]/40 bg-[var(--kitchnlive-green)]/12 text-[var(--kitchnlive-green)]",
  OCCUPIED: "border-[var(--kitchnlive-coral)]/50 bg-[var(--kitchnlive-coral)]/12 text-[#b85c3d] dark:text-[#f1a487]",
  RESERVED: "border-[var(--kitchnlive-lime)]/50 bg-[var(--kitchnlive-lime)]/15 text-[var(--kitchnlive-deep-green)] dark:text-[var(--kitchnlive-lime)]",
  CLEANING: "border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-paper)] text-[var(--kitchnlive-muted)] dark:border-[#31534a] dark:bg-[#183b35]",
  OUT_OF_SERVICE: "border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-paper)] text-[var(--kitchnlive-muted)] opacity-60 dark:border-[#31534a] dark:bg-[#183b35]",
};

const STATUS_LABEL: Record<TableStatusDto, string> = {
  AVAILABLE: "Available",
  OCCUPIED: "Occupied",
  RESERVED: "Reserved",
  CLEANING: "Cleaning",
  OUT_OF_SERVICE: "Out of service",
};

export function TableTile({
  table,
  highlighted = false,
  onSelect,
  style,
}: {
  table: RestaurantTable;
  highlighted?: boolean;
  onSelect: (tableId: string) => void;
  style?: React.CSSProperties;
}) {
  return (
    <button
      type="button"
      aria-label={`${table.name ?? `Table ${table.number}`}, ${STATUS_LABEL[table.status]}`}
      aria-pressed={highlighted}
      onClick={() => onSelect(table.id)}
      style={style}
      className={cn(
        "absolute flex min-h-11 min-w-11 flex-col items-center justify-center gap-1 rounded-[var(--kitchnlive-radius-sm)] border-2 px-2 text-xs font-medium shadow-[0_8px_18px_rgb(16_37_33_/_12%)] transition-transform hover:scale-[1.03] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--kitchnlive-lime)]",
        STATUS_STYLES[table.status],
        highlighted && "ring-2 ring-[var(--kitchnlive-lime)] ring-offset-2 ring-offset-background",
      )}
    >
      <TableShapeIcon shape={table.shape} capacity={table.capacity} className="h-6 w-6" />
      <span className="max-w-full truncate text-sm font-semibold">{table.name ?? `T${table.number}`}</span>
      <span className="flex items-center gap-1 text-[11px] opacity-80">
        <Users className="h-3 w-3" />
        {table.capacity}
      </span>
      {(table.status === "OCCUPIED" || table.status === "RESERVED") && (
        <ElapsedTimer since={table.statusSince} className="flex items-center gap-1 text-[10px] opacity-70" />
      )}
    </button>
  );
}
