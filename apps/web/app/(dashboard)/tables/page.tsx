"use client";

import { ArrowLeft, LayoutGrid, Plus } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AddFloorDialog } from "@/components/tables/add-floor-dialog";
import { EditableTableTile } from "@/components/tables/editable-table-tile";
import { RenameFloorDialog } from "@/components/tables/rename-floor-dialog";
import { TableActionPanel } from "@/components/tables/table-action-panel";
import { TableEditorDialog } from "@/components/tables/table-editor-dialog";
import { TableTile } from "@/components/tables/table-tile";
import { WaitlistPanel } from "@/components/tables/waitlist-panel";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { BranchNotice } from "@/components/layout/branch-notice";
import { QueryError } from "@/components/ui/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import { ResponsiveTabs } from "@/components/ui/nav-picker";
import { TableRequestsBar } from "@/components/tables/table-requests-bar";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { useBranch } from "@/hooks/use-branch";
import { useFloors, type RestaurantTable } from "@/hooks/use-tables";
import { getSafeFloorCommandReturnHref } from "@/lib/floor-command-navigation";
import { getSelectedTable } from "@/lib/table-action-panel";
import { getTableCanvasFrame, getTableCanvasViewport } from "@/lib/table-canvas";
import { getOperationalRefreshState } from "@/lib/operational-sync";

export default function TablesPage() {
  const searchParams = useSearchParams();
  const { branchId } = useBranch();
  const { data: me } = useCurrentUser();
  // tables.view is read-only (status updates stay available); layout edits need tables.manage.
  const canManage = hasPermission(me?.user, "tables.manage");
  const floorsQuery = useFloors(branchId);
  const { data: floors } = floorsQuery;
  const refreshState = getOperationalRefreshState(Boolean(floors), floorsQuery.isError);
  const { isLoading: branchLoading } = useBranch();
  const isLoading = floorsQuery.isLoading || branchLoading;
  const [activeFloorId, setActiveFloorId] = useState<string | undefined>(undefined);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(() => searchParams.get("tableId"));
  const [editModeRequested, setEditMode] = useState(false);
  const editMode = canManage && editModeRequested;
  const [editorTable, setEditorTable] = useState<RestaurantTable | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  // Forces a fresh mount of TableEditorDialog every time it's opened, so its
  // internal form state (number, bulk-mode toggle, etc.) never carries over
  // stale values from a previous open.
  const [editorKey, setEditorKey] = useState(0);
  const requestedFloorId = searchParams.get("floorId");
  const returnTo = getSafeFloorCommandReturnHref(searchParams.get("returnTo"));

  // On phones the floor plan is shrunk to fit the screen instead of scrolling
  // sideways (view mode only — dragging needs real pixel coordinates).
  const cardRef = useRef<HTMLDivElement>(null);
  const [availableWidth, setAvailableWidth] = useState(0);
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const measure = () => {
      const cs = getComputedStyle(el);
      setAvailableWidth(el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isLoading, floors?.length]);

  const requestedFloor = floors?.find((floor) => floor.id === requestedFloorId);
  const activeFloor = floors?.find((f) => f.id === (activeFloorId ?? requestedFloor?.id ?? floors[0]?.id));
  const selectedTable = getSelectedTable(activeFloor?.tables ?? [], selectedTableId);
  const allTables = floors?.flatMap((f) => f.tables) ?? [];
  const availableTables = allTables.filter((t) => t.status === "AVAILABLE");

  const tableCanvasFrame = getTableCanvasFrame(activeFloor?.tables ?? []);
  const { width: canvasWidth, height: canvasHeight, offsetX: tableOffsetX, offsetY: tableOffsetY } = tableCanvasFrame;
  const tableCanvasViewport = getTableCanvasViewport(tableCanvasFrame, availableWidth, editMode);

  const openAddTable = () => {
    setEditorTable(null);
    setEditorOpen(true);
    setEditorKey((k) => k + 1);
  };
  const openEditTable = (table: RestaurantTable) => {
    setEditorTable(table);
    setEditorOpen(true);
    setEditorKey((k) => k + 1);
  };

  return (
    <div className="kitchnlive-tables flex flex-col gap-6 pb-3">
      <TableRequestsBar branchId={branchId} />
      {refreshState === "STALE_DATA" && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning">
          <span>Could not refresh live table data. Showing the last confirmed floor state.</span>
          <Button variant="outline" size="sm" onClick={() => void floorsQuery.refetch()}>Try again</Button>
        </div>
      )}
      <div className="flex flex-col gap-3 rounded-[var(--kitchnlive-radius)] border border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-gradient-surface)] px-5 py-5 shadow-sm sm:flex-row sm:items-start sm:justify-between sm:gap-4 dark:border-[#31534a] dark:bg-[var(--kitchnlive-gradient-dark)]">
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-[0.16em] text-[var(--kitchnlive-green)] dark:text-[var(--kitchnlive-lime)]">Floor operations</p>
          <h1 className="text-[32px] font-semibold tracking-tight text-[var(--kitchnlive-ink)] dark:text-[var(--kitchnlive-cream)]">Tables</h1>
          <p className="text-sm text-[var(--kitchnlive-muted)] dark:text-[#c7d3cd]">
            {editMode
              ? "Drag tables to match your floor — changes save automatically"
              : "Live floor status — tap a table to update it"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        {returnTo && <Button variant="outline" size="sm" className="h-11 w-full sm:h-8 sm:w-auto" render={<Link href={returnTo} />}><ArrowLeft className="h-4 w-4" />Back to Floor Command</Button>}
        {canManage && floors && floors.length > 0 && (
          <Button variant={editMode ? "default" : "outline"} size="sm" className="h-11 w-full sm:h-8 sm:w-auto" onClick={() => setEditMode((v) => !v)}>
            <LayoutGrid className="h-4 w-4" />
            {editMode ? "Done editing" : "Edit floor plan"}
          </Button>
        )}</div>
      </div>

      {isLoading ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : floorsQuery.isError && !floors ? (
        <QueryError
          error={floorsQuery.error}
          what="the tables"
          onRetry={() => void floorsQuery.refetch()}
          retrying={floorsQuery.isFetching}
        />
      ) : !branchId ? (
        <BranchNotice />
      ) : floors && floors.length > 0 ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_21rem]">
          <div className="flex flex-col gap-4">
            <div className="flex min-w-0 flex-wrap items-center gap-2 [&_button]:max-sm:min-h-10">
              {(floors.length > 1 || editMode) && (
                <ResponsiveTabs
                  className="max-lg:w-full"
                  label="Floor"
                  value={activeFloorId ?? floors[0].id}
                  onChange={setActiveFloorId}
                  items={floors.map((f) => ({ id: f.id, label: f.name }))}
                />
              )}
              {editMode && (
                <>
                  <RenameFloorDialog
                    branchId={branchId}
                    floorId={activeFloor?.id ?? floors[0].id}
                    currentName={activeFloor?.name ?? floors[0].name}
                  />
                  <AddFloorDialog branchId={branchId} />
                  <Button variant="outline" size="sm" onClick={openAddTable}>
                    <Plus className="h-4 w-4" />
                    Add table
                  </Button>
                </>
              )}
            </div>

            <Card ref={cardRef} className="overflow-auto border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-paper)]/55 p-3 shadow-sm dark:border-[#31534a] dark:bg-[#102521]/60 sm:p-6">
              {selectedTable && <p role="status" className="mb-3 rounded-[var(--kitchnlive-radius-sm)] border border-[var(--kitchnlive-lime)]/45 bg-[var(--kitchnlive-lime)]/12 px-3 py-2 text-sm font-medium text-[var(--kitchnlive-ink)] dark:text-[var(--kitchnlive-cream)]">Managing {selectedTable.name ?? `Table ${selectedTable.number}`}</p>}
              <div
                className="relative"
                style={{
                  width: tableCanvasViewport.width,
                  height: tableCanvasViewport.height,
                  minWidth: "100%",
                }}
              >
                <div
                  className="absolute top-0 origin-top-left"
                  style={{
                    left: tableCanvasViewport.canvasLeft,
                    width: canvasWidth,
                    height: canvasHeight,
                    transform: tableCanvasViewport.scale === 1 ? undefined : `scale(${tableCanvasViewport.scale})`,
                  }}
                >
                <div style={{ transform: `translate(${tableOffsetX}px, ${tableOffsetY}px)` }}>
                  {activeFloor?.tables.map((table) =>
                    editMode ? (
                      <EditableTableTile
                        key={table.id}
                        table={table}
                        branchId={branchId}
                        onEdit={() => openEditTable(table)}
                      />
                    ) : (
                      <TableTile
                        key={table.id}
                        table={table}
                        highlighted={table.id === selectedTable?.id}
                        onSelect={setSelectedTableId}
                        style={{
                          left: table.posX,
                          top: table.posY,
                          width: table.width,
                          height: table.height,
                        }}
                      />
                    ),
                  )}
                </div>
                {activeFloor?.tables.length === 0 && (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    No tables on this floor yet.
                  </p>
                )}
                </div>
              </div>
            </Card>

            <div className="flex flex-wrap gap-4 rounded-[var(--kitchnlive-radius-sm)] border border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-cream)]/60 px-3 py-2 text-xs text-[var(--kitchnlive-muted)] dark:border-[#31534a] dark:bg-[#183b35]/60 dark:text-[#c7d3cd]">
              <Legend color="bg-[var(--kitchnlive-green)]" label="Available" />
              <Legend color="bg-[var(--kitchnlive-coral)]" label="Occupied" />
              <Legend color="bg-[var(--kitchnlive-lime)]" label="Reserved" />
              <Legend color="bg-[var(--kitchnlive-muted)]" label="Cleaning / out of service" />
            </div>
          </div>

          <aside className="flex min-w-0 flex-col gap-6 xl:sticky xl:top-4 xl:max-h-[calc(100dvh-7rem)] xl:overflow-y-auto xl:pr-1">
            {selectedTable && <TableActionPanel allTables={allTables} branchId={branchId} table={selectedTable} onClose={() => setSelectedTableId(null)} />}
            <WaitlistPanel branchId={branchId} availableTables={availableTables} />
          </aside>
        </div>
      ) : (
        <Card className="flex flex-col items-center gap-3 p-16 text-center">
          <p className="text-sm font-medium text-foreground">No floors yet</p>
          <p className="text-sm text-muted-foreground">{canManage ? "Add your first floor to start building the layout." : "Ask a manager to set up the floor plan."}</p>
          {canManage && <AddFloorDialog branchId={branchId} />}
        </Card>
      )}

      {activeFloor && (
        <TableEditorDialog
          key={editorKey}
          branchId={branchId}
          floorId={activeFloor.id}
          table={editorTable}
          open={editorOpen}
          onOpenChange={setEditorOpen}
        />
      )}
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className={`h-2.5 w-2.5 rounded-full ${color}`} />
      {label}
    </div>
  );
}
