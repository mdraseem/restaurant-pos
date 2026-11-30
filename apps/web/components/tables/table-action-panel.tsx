"use client";

import type { TableStatusDto } from "@nodedr-restaurant/types";
import { ClipboardList, Merge, Plus, QrCode, Users, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useUpdateTableStatus, type RestaurantTable } from "@/hooks/use-tables";
import { getTableActionAvailability, TABLE_STATUS_LABEL } from "@/lib/table-action-panel";
import { getTableStatusUpdateErrorMessage } from "@/lib/table-status-feedback";
import { toast } from "@/lib/toast";
import { BillTableDialog } from "./bill-table-dialog";
import { ElapsedTimer } from "./elapsed-timer";
import { MergeTableDialog } from "./merge-table-dialog";
import { TableQrDialog } from "./table-qr-dialog";

const STATUS_TONE: Record<TableStatusDto, string> = {
  AVAILABLE: "bg-[var(--kitchnlive-green)]/12 text-[var(--kitchnlive-green)]",
  OCCUPIED: "bg-[var(--kitchnlive-coral)]/12 text-[#b85c3d] dark:text-[#f1a487]",
  RESERVED: "bg-[var(--kitchnlive-lime)]/15 text-[var(--kitchnlive-deep-green)] dark:text-[var(--kitchnlive-lime)]",
  CLEANING: "bg-[var(--kitchnlive-paper)] text-[var(--kitchnlive-muted)] dark:bg-[#183b35]",
  OUT_OF_SERVICE: "bg-[var(--kitchnlive-paper)] text-[var(--kitchnlive-muted)] dark:bg-[#183b35]",
};

export function TableActionPanel({
  allTables,
  branchId,
  onClose,
  table,
}: {
  allTables: RestaurantTable[];
  branchId: string | null;
  onClose: () => void;
  table: RestaurantTable;
}) {
  const router = useRouter();
  const updateStatus = useUpdateTableStatus(branchId);
  const actions = getTableActionAvailability(table.status);
  const [qrOpen, setQrOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [billOpen, setBillOpen] = useState(false);

  const updateTableStatus = (status: TableStatusDto) => {
    updateStatus.mutate(
      { id: table.id, status },
      { onError: (error) => toast.error(getTableStatusUpdateErrorMessage(error)) },
    );
  };

  return (
    <>
      <Card className="flex flex-col gap-4 border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-cream)]/95 p-4 shadow-[var(--kitchnlive-shadow)] dark:border-[#31534a] dark:bg-[#102521]/95 sm:p-5" aria-label="Table management panel">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--kitchnlive-muted)] dark:text-[#c7d3cd]">Selected table</p>
            <h2 className="mt-1 text-xl font-semibold text-[var(--kitchnlive-ink)] dark:text-[var(--kitchnlive-cream)]">{table.name ?? `Table ${table.number}`}</h2>
          </div>
          <Button variant="ghost" size="icon" className="min-h-11 min-w-11" onClick={onClose} aria-label="Close table management panel">
            <X className="h-4 w-4" />
          </Button>
        </div>

        <section className="grid grid-cols-2 gap-2 text-sm" aria-label="Table information">
          <Info label="Status"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${STATUS_TONE[table.status]}`}>{TABLE_STATUS_LABEL[table.status]}</span></Info>
          <Info label="Capacity"><span className="inline-flex items-center gap-1 font-medium"><Users className="h-3.5 w-3.5" />{table.capacity}</span></Info>
          <Info label="Guests"><span className="font-medium">Not recorded</span></Info>
          <Info label="Duration">
            {table.status === "OCCUPIED" || table.status === "RESERVED" ? <ElapsedTimer since={table.statusSince} /> : <span className="font-medium">—</span>}
          </Info>
        </section>

        <section className="flex flex-col gap-2 border-t border-border pt-4" aria-labelledby="primary-operations">
          <h3 id="primary-operations" className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--kitchnlive-muted)] dark:text-[#c7d3cd]">Primary operations</h3>
          {actions.canStartOrder && <ActionButton icon={<Plus className="h-4 w-4" />} onClick={() => router.push(`/pos?tableId=${table.id}`)}>New order</ActionButton>}
          {actions.canAddRound && <ActionButton icon={<Plus className="h-4 w-4" />} onClick={() => router.push(`/pos?tableId=${table.id}`)}>Add another round</ActionButton>}
          {actions.canBill && <ActionButton icon={<ClipboardList className="h-4 w-4" />} onClick={() => setBillOpen(true)}>Bill this table</ActionButton>}
          <ActionButton icon={<QrCode className="h-4 w-4" />} onClick={() => setQrOpen(true)}>View QR code</ActionButton>
        </section>

        <section className="flex flex-col gap-2 border-t border-border pt-4" aria-labelledby="status-actions">
          <h3 id="status-actions" className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--kitchnlive-muted)] dark:text-[#c7d3cd]">Table status</h3>
          <div className="grid grid-cols-2 gap-2">
            {(Object.keys(TABLE_STATUS_LABEL) as TableStatusDto[]).map((status) => (
              <Button
                key={status}
                variant={status === table.status ? "secondary" : "outline"}
                className="min-h-11 justify-start"
                disabled={status === table.status || updateStatus.isPending}
                onClick={() => updateTableStatus(status)}
              >
                {TABLE_STATUS_LABEL[status]}
              </Button>
            ))}
          </div>
          {actions.canMerge && <Button variant="outline" className="min-h-11 justify-start" onClick={() => setMergeOpen(true)}><Merge className="h-4 w-4" />Merge another table&apos;s bill here</Button>}
        </section>
      </Card>

      <TableQrDialog table={table} branchId={branchId} open={qrOpen} onOpenChange={setQrOpen} />
      <MergeTableDialog branchId={branchId} table={table} allTables={allTables} open={mergeOpen} onOpenChange={setMergeOpen} />
      <BillTableDialog table={table} branchId={branchId} open={billOpen} onOpenChange={setBillOpen} />
    </>
  );
}

function ActionButton({ children, icon, onClick }: { children: React.ReactNode; icon: React.ReactNode; onClick: () => void }) {
  return <Button className="min-h-11 justify-start bg-[var(--kitchnlive-green)] text-[var(--kitchnlive-cream)] hover:bg-[var(--kitchnlive-deep-green)]" onClick={onClick}>{icon}{children}</Button>;
}

function Info({ children, label }: { children: React.ReactNode; label: string }) {
  return <div className="rounded-[var(--kitchnlive-radius-sm)] border border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-paper)]/75 px-3 py-2 dark:border-[#31534a] dark:bg-[#183b35]/70"><p className="text-xs text-[var(--kitchnlive-muted)] dark:text-[#c7d3cd]">{label}</p><div className="mt-1 text-sm text-[var(--kitchnlive-ink)] dark:text-[var(--kitchnlive-cream)]">{children}</div></div>;
}
