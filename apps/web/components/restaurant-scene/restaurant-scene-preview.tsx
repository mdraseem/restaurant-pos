"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Box, ChefHat, ChevronDown, ChevronUp, LayoutGrid, MonitorOff, RotateCw, Save, Settings2, Undo2, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "@/lib/toast";
import { ApiError } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrentUser, hasPermission } from "@/hooks/use-auth";
import { useBranch } from "@/hooks/use-branch";
import { useFloorLayout } from "@/hooks/use-floor-layout";
import { useOpenOrdersForTable } from "@/hooks/use-orders";
import { useFloors, useUpdateTable, useUpdateTableLayout, type RestaurantTable } from "@/hooks/use-tables";
import { cn } from "@/lib/utils";
import { getFloorCommandContext, getTableManagementHref } from "@/lib/floor-command-navigation";
import { getOperationalRefreshState } from "@/lib/operational-sync";
import { TableLayout2d } from "./table-layout-2d";
import { clampLayoutPosition, getLayoutBounds, getSceneSelectedTableId, getSceneTableStatusFilterMatch, getSceneTableStatusSummary, TABLE_STATUS_META, tableLabel, toSceneTables, type SceneTableStatusFilter } from "./scene-layout";

const RestaurantSceneCanvas = dynamic(() => import("./restaurant-scene-canvas").then((module) => module.RestaurantSceneCanvas), {
  ssr: false,
  loading: () => <Skeleton className="h-96 rounded-2xl bg-slate-800" />,
});

type SceneMode = "3d" | "2d";
type DraftTable = Pick<RestaurantTable, "posX" | "posY" | "rotation" | "shape" | "capacity">;
type DraftsByFloor = Record<string, Record<string, DraftTable>>;

function draftFor(table: RestaurantTable): DraftTable {
  return { posX: table.posX, posY: table.posY, rotation: table.rotation, shape: table.shape, capacity: table.capacity };
}

/**
 * `embedded` keeps the working scene editor self-contained while allowing
 * operator surfaces to supply their own page-level context.
 */
export function RestaurantScenePreview({ embedded = false, immersive = false }: { embedded?: boolean; immersive?: boolean }) {
  const searchParams = useSearchParams();
  const initialContext = useMemo(() => getFloorCommandContext(searchParams), [searchParams]);
  const { branchId } = useBranch();
  const { data: currentUser } = useCurrentUser();
  const canManage = hasPermission(currentUser?.user, "tables.manage");
  const { data: floors, isLoading, isError, refetch } = useFloors(branchId);
  const refreshState = getOperationalRefreshState(Boolean(floors), isError);
  const updateLayout = useUpdateTableLayout(branchId);
  const updateTable = useUpdateTable(branchId);
  const [floorId, setFloorId] = useState<string | null>(() => initialContext.floorId);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(() => initialContext.tableId);
  const [mode, setMode] = useState<SceneMode>(() => initialContext.mode);
  const [statusFilter, setStatusFilter] = useState<SceneTableStatusFilter>(() => initialContext.statusFilter);
  const [editing, setEditing] = useState(false);
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [draftsByFloor, setDraftsByFloor] = useState<DraftsByFloor>({});
  const [inspectorExpanded, setInspectorExpanded] = useState(false);

  const activeFloor = floors?.find((floor) => floor.id === floorId) ?? floors?.[0];
  const floorLayout = useFloorLayout(branchId, activeFloor?.id ?? null);
  const bounds = useMemo(() => getLayoutBounds(activeFloor?.tables ?? [], floorLayout.data?.document), [activeFloor?.id, activeFloor?.tables, floorLayout.data?.document]);
  const floorDrafts = activeFloor ? draftsByFloor[activeFloor.id] : undefined;
  const displayedTables = useMemo(() => activeFloor?.tables.map((table) => ({ ...table, ...(floorDrafts?.[table.id] ?? {}) })) ?? [], [activeFloor?.tables, floorDrafts]);
  const sceneTables = useMemo(() => toSceneTables(displayedTables, bounds), [displayedTables, bounds]);
  const visibleSelectedTableId = getSceneSelectedTableId(selectedTableId, sceneTables);
  const selectedTable = sceneTables.find((table) => table.id === visibleSelectedTableId) ?? null;
  const tableStatusSummary = useMemo(() => getSceneTableStatusSummary(displayedTables), [displayedTables]);
  const matchingTableCount = useMemo(() => displayedTables.filter((table) => getSceneTableStatusFilterMatch(table.status, statusFilter)).length, [displayedTables, statusFilter]);
  const selectionUnavailable = selectedTableId !== null && visibleSelectedTableId === null;
  const tableManagementHref = getTableManagementHref({ floorId: activeFloor?.id ?? null, tableId: visibleSelectedTableId, mode, statusFilter });
  const { data: openOrders, isLoading: ordersLoading } = useOpenOrdersForTable(branchId, selectedTable?.id ?? null);
  const hasChanges = useMemo(() => {
    if (!floors) return false;
    return floors.some((floor) => floor.tables.some((table) => {
      const draft = draftsByFloor[floor.id]?.[table.id];
      return !!draft && (draft.posX !== table.posX || draft.posY !== table.posY || draft.rotation !== table.rotation || draft.shape !== table.shape || draft.capacity !== table.capacity);
    }));
  }, [draftsByFloor, floors]);

  const startEditing = () => {
    if (!canManage || !activeFloor) return;
    setDraftsByFloor((current) => current[activeFloor.id] ? current : { ...current, [activeFloor.id]: Object.fromEntries(activeFloor.tables.map((table) => [table.id, draftFor(table)])) });
    setEditing(true);
  };
  const updateDraft = (tableId: string, patch: Partial<DraftTable>) => {
    if (!activeFloor) return;
    const original = activeFloor.tables.find((table) => table.id === tableId);
    if (!original) return;
    setDraftsByFloor((current) => {
      const next = { ...(current[activeFloor.id]?.[tableId] ?? draftFor(original)), ...patch };
      const position = clampLayoutPosition({ ...original, ...next }, next, bounds, snapToGrid);
      return { ...current, [activeFloor.id]: { ...current[activeFloor.id], [tableId]: { ...next, ...position } } };
    });
  };
  const selectFloor = (nextFloorId: string) => { setFloorId(nextFloorId); setSelectedTableId(null); setInspectorExpanded(false); };
  const selectTable = (tableId: string) => { setSelectedTableId(tableId || null); setInspectorExpanded(!!tableId); };
  const cancelEditing = () => { setDraftsByFloor({}); setEditing(false); };
  const saveChanges = async () => {
    if (!floors || !hasChanges) return;
    const changed = floors.flatMap((floor) => floor.tables.flatMap((table) => {
      const draft = draftsByFloor[floor.id]?.[table.id];
      if (!draft) return [];
      const changedLayout = draft.posX !== table.posX || draft.posY !== table.posY || draft.rotation !== table.rotation;
      const changedDetails = draft.shape !== table.shape || draft.capacity !== table.capacity;
      return changedLayout || changedDetails ? [{ table, draft, changedLayout, changedDetails }] : [];
    }));
    const layoutUpdates = changed.filter((item) => item.changedLayout).map(({ table, draft }) => ({ id: table.id, posX: draft.posX, posY: draft.posY, width: table.width, height: table.height, rotation: draft.rotation }));
    const actions: Promise<unknown>[] = [];
    if (layoutUpdates.length) actions.push(updateLayout.mutateAsync(layoutUpdates));
    for (const { table, draft, changedDetails } of changed) if (changedDetails) actions.push(updateTable.mutateAsync({ id: table.id, dto: { shape: draft.shape, capacity: draft.capacity } }));
    const results = await Promise.allSettled(actions);
    const failures = results.filter((result) => result.status === "rejected");
    if (failures.length) {
      const reason = failures[0].status === "rejected" && failures[0].reason instanceof ApiError ? failures[0].reason.message : "Some table changes could not be saved";
      toast.error(reason);
      return;
    }
    setDraftsByFloor({});
    setEditing(false);
    toast.success(`${changed.length} table${changed.length === 1 ? "" : "s"} saved`);
  };

  if (isLoading) return <div aria-busy="true" aria-label="Loading table data"><Skeleton className="h-[32rem] rounded-2xl" /></div>;
  if (refreshState === "INITIAL_ERROR") return <Card className="items-center gap-3 border-rose-400/30 bg-rose-950/15 p-8 text-center"><MonitorOff className="h-7 w-7 text-rose-300" /><div><p className="font-medium">The restaurant scene could not load.</p><p className="mt-1 text-sm text-slate-300">Live table counts are unavailable until the table request succeeds.</p></div><Button variant="outline" onClick={() => void refetch()}>Try again</Button></Card>;
  if (!floors || floors.length === 0) return <Card className="items-center gap-4 border-dashed p-10 text-center"><LayoutGrid className="h-8 w-8 text-muted-foreground" /><div><h2 className="font-semibold">Your restaurant has no floor plan yet</h2><p className="mt-1 text-sm text-muted-foreground">Create a floor and tables to see the restaurant scene.</p></div><Button render={<Link href="/tables" />}>Open table management</Button></Card>;

  return <section className={cn("border border-[var(--kitchnlive-green)]/30 bg-[radial-gradient(circle_at_top_left,color-mix(in_srgb,var(--kitchnlive-lime),transparent_88%),transparent_36%),var(--kitchnlive-ink)] text-[var(--kitchnlive-cream)] shadow-[var(--kitchnlive-shadow)]", immersive ? "rounded-2xl p-3 sm:p-4" : embedded ? "rounded-2xl p-4" : "rounded-3xl p-4 sm:p-6")}>
    <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
      <div>{!embedded && <><p className="text-xs font-semibold uppercase tracking-[0.22em] text-[var(--kitchnlive-lime)]">Kitchnlive POS · floor command</p><h1 className="mt-1 text-2xl font-semibold tracking-tight">Restaurant floor command</h1></>}<p className={cn("text-sm text-[#d7e2dc]", !embedded && "mt-1")}>{editing ? "Drag tables or use the precise controls. Changes are local until saved." : "Select a table to inspect its live operational context."}</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="scene-floor">Floor</label><select id="scene-floor" value={activeFloor?.id ?? ""} onChange={(event) => selectFloor(event.target.value)} disabled={editing && hasChanges} className="h-10 rounded-[var(--kitchnlive-radius-sm)] border border-[#4c7067] bg-[#183b35] px-3 text-sm text-[var(--kitchnlive-cream)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--kitchnlive-lime)] disabled:opacity-50">{floors.map((floor) => <option key={floor.id} value={floor.id}>{floor.name}</option>)}</select>
        <div className="flex rounded-[var(--kitchnlive-radius-sm)] border border-[#4c7067] bg-[#183b35] p-1" aria-label="Scene view"><Button variant="ghost" size="sm" aria-pressed={mode === "3d"} onClick={() => setMode("3d")} className={cn("min-h-9 text-[#d7e2dc] hover:bg-[#31534a] hover:text-[var(--kitchnlive-cream)]", mode === "3d" && "bg-[var(--kitchnlive-lime)]/15 text-[var(--kitchnlive-lime)]")}><Box />3D</Button><Button variant="ghost" size="sm" aria-pressed={mode === "2d"} onClick={() => setMode("2d")} className={cn("min-h-9 text-[#d7e2dc] hover:bg-[#31534a] hover:text-[var(--kitchnlive-cream)]", mode === "2d" && "bg-[var(--kitchnlive-lime)]/15 text-[var(--kitchnlive-lime)]")}><LayoutGrid />2D</Button></div>
        {canManage && !editing && <Button onClick={startEditing} className="min-h-10 bg-[var(--kitchnlive-lime)] text-[var(--kitchnlive-ink)] hover:bg-[#cce87a]"><Settings2 />Edit layout</Button>}
        {editing && <><Button variant="outline" onClick={cancelEditing} disabled={updateLayout.isPending || updateTable.isPending} className="min-h-10 border-[#4c7067] bg-transparent text-[var(--kitchnlive-cream)] hover:bg-[#31534a] hover:text-[var(--kitchnlive-cream)]"><Undo2 />Cancel</Button><Button onClick={() => void saveChanges()} disabled={!hasChanges || updateLayout.isPending || updateTable.isPending} className="min-h-10 bg-[var(--kitchnlive-lime)] text-[var(--kitchnlive-ink)] hover:bg-[#cce87a]"><Save />{updateLayout.isPending || updateTable.isPending ? "Saving…" : "Save changes"}</Button></>}
      </div>
    </div>
    {refreshState === "STALE_DATA" && <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/40 bg-amber-950/30 px-4 py-3 text-sm text-amber-50"><span>Could not refresh live table data. Showing the last confirmed floor state.</span><Button variant="outline" size="sm" onClick={() => void refetch()} className="border-amber-300/50 bg-transparent text-amber-50 hover:bg-amber-300/10 hover:text-amber-50">Try again</Button></div>}
    <TableStatusSummary summary={tableStatusSummary} activeFilter={statusFilter} onFilterChange={setStatusFilter} />
    {editing && <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--kitchnlive-lime)]/25 bg-[#183b35] px-4 py-3 text-sm"><span className="font-medium text-[var(--kitchnlive-cream)]">{hasChanges ? "Unsaved table changes" : "Edit mode — no unsaved changes"}</span><label className="flex items-center gap-2 text-[#d7e2dc]"><input type="checkbox" checked={snapToGrid} onChange={(event) => setSnapToGrid(event.target.checked)} className="size-4 accent-[var(--kitchnlive-lime)]" />Snap to {20}px grid</label></div>}
    <div className={cn("gap-4", immersive ? "relative" : "grid xl:grid-cols-[minmax(0,1fr)_19rem]")}>
      <div className="relative">{mode === "3d" ? <RestaurantSceneCanvas tables={sceneTables} bounds={bounds} architectureDocument={floorLayout.data?.document} selectedTableId={visibleSelectedTableId} statusFilter={statusFilter} editing={editing} snapToGrid={snapToGrid} onSelect={selectTable} onMove={(id, position) => updateDraft(id, position)} immersive={immersive} /> : <TableLayout2d tables={sceneTables} bounds={bounds} architectureDocument={floorLayout.data?.document} selectedTableId={visibleSelectedTableId} statusFilter={statusFilter} editing={editing} snapToGrid={snapToGrid} onSelect={selectTable} onMove={(id, position) => updateDraft(id, position)} immersive={immersive} />}{sceneTables.length === 0 && <div className="absolute inset-x-4 top-4 rounded-xl border border-dashed border-[var(--kitchnlive-lime)]/40 bg-[var(--kitchnlive-ink)]/90 p-3 text-center text-sm text-[var(--kitchnlive-cream)]">No tables are configured on this floor. <Link className="font-semibold text-[var(--kitchnlive-lime)] underline-offset-4 hover:underline" href="/tables">Open table management</Link></div>}{statusFilter !== "ALL" && matchingTableCount === 0 && <p role="status" className="absolute inset-x-4 top-4 rounded-xl border border-amber-300/40 bg-slate-950/90 p-3 text-center text-sm text-amber-50">No {TABLE_STATUS_META[statusFilter].label.toLowerCase()} tables match this filter. All tables remain selectable.</p>}<p className="mt-3 text-xs text-slate-400">{editing ? "Drag tables in either view. Architectural walls are read-only in this preview." : "Drag to orbit, scroll to zoom, and choose 2D whenever it is more practical."}</p>{immersive && <ImmersiveInspector table={selectedTable} selectionUnavailable={selectionUnavailable} managementHref={tableManagementHref} orders={openOrders ?? []} ordersLoading={ordersLoading} editing={editing} expanded={inspectorExpanded} onToggle={() => setInspectorExpanded((value) => !value)} onChange={updateDraft} />}</div>
      {!immersive && <SelectedTablePanel table={selectedTable} selectionUnavailable={selectionUnavailable} managementHref={tableManagementHref} orders={openOrders ?? []} ordersLoading={ordersLoading} editing={editing} onChange={updateDraft} />}
    </div>
  </section>;
}

function TableStatusSummary({ summary, activeFilter, onFilterChange }: { summary: ReturnType<typeof getSceneTableStatusSummary>; activeFilter: SceneTableStatusFilter; onFilterChange: (filter: SceneTableStatusFilter) => void }) {
  const items = [
    { filter: "ALL", label: "Total", value: summary.total, className: "border-[#4c7067] bg-[#183b35] text-[var(--kitchnlive-cream)]" },
    { filter: "AVAILABLE", label: "Available", value: summary.available, className: "border-[var(--kitchnlive-green)]/60 bg-[var(--kitchnlive-green)]/15 text-[#dff8eb]" },
    { filter: "OCCUPIED", label: "Occupied", value: summary.occupied, className: "border-[var(--kitchnlive-coral)]/60 bg-[var(--kitchnlive-coral)]/15 text-[#ffd8cc]" },
    { filter: "RESERVED", label: "Reserved", value: summary.reserved, className: "border-[var(--kitchnlive-lime)]/60 bg-[var(--kitchnlive-lime)]/12 text-[var(--kitchnlive-lime)]" },
  ] as const;
  return <div aria-label="Live table status summary" className="mb-4 flex flex-wrap gap-2">{items.map((item) => <button key={item.filter} type="button" aria-pressed={activeFilter === item.filter} onClick={() => onFilterChange(item.filter)} className={cn("flex min-h-11 min-w-24 items-center justify-between gap-3 rounded-[var(--kitchnlive-radius-sm)] border px-3 py-2 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--kitchnlive-lime)]", item.className, activeFilter === item.filter ? "ring-2 ring-[var(--kitchnlive-lime)] ring-offset-2 ring-offset-[var(--kitchnlive-ink)]" : "hover:brightness-110")}><span className="text-xs font-medium">{item.label}</span><span className="text-lg font-semibold tabular-nums">{item.value}</span></button>)}</div>;
}

function ImmersiveInspector({ table, selectionUnavailable, managementHref, orders, ordersLoading, editing, expanded, onToggle, onChange }: { table: ReturnType<typeof toSceneTables>[number] | null; selectionUnavailable: boolean; managementHref: string; orders: { id: string; orderNumber: string; totalAmount: string; status: string }[]; ordersLoading: boolean; editing: boolean; expanded: boolean; onToggle: () => void; onChange: (id: string, patch: Partial<DraftTable>) => void }) {
  if (!table) return <div className="pointer-events-none absolute bottom-10 left-3 rounded-full border border-[#4c7067] bg-[#102521]/90 px-3 py-2 text-xs text-[#d7e2dc] backdrop-blur-sm">{selectionUnavailable ? "The selected table is no longer available." : "Select a table to inspect its service status."}</div>;
  const status = TABLE_STATUS_META[table.status];
  return <aside aria-label={`Table inspector for ${tableLabel(table)}`} className="absolute bottom-10 right-3 w-[min(19rem,calc(100%-1.5rem))] overflow-hidden rounded-2xl border border-[#4c7067] bg-[#102521]/95 shadow-2xl shadow-[#102521]/60 backdrop-blur-md">
    <button type="button" onClick={onToggle} aria-expanded={expanded} className="flex min-h-14 w-full items-center justify-between gap-3 p-3 text-left transition hover:bg-[#183b35] focus-visible:outline-2 focus-visible:outline-[var(--kitchnlive-lime)]"><span><span className="block text-xs font-semibold uppercase tracking-[0.16em] text-[var(--kitchnlive-lime)]">Table inspector</span><span className="mt-1 block font-semibold text-[var(--kitchnlive-cream)]">{tableLabel(table)}</span></span><span className="flex items-center gap-2"><span className={cn("rounded-full border px-2 py-1 text-[11px] font-semibold", status.className)}>{status.label}</span>{expanded ? <ChevronDown className="size-4 text-[var(--kitchnlive-lime)]" /> : <ChevronUp className="size-4 text-[var(--kitchnlive-lime)]" />}</span></button>
    {expanded && <div className="max-h-[min(50vh,28rem)] overflow-y-auto border-t border-[#31534a] p-3"><SelectedTablePanel table={table} selectionUnavailable={false} managementHref={managementHref} orders={orders} ordersLoading={ordersLoading} editing={editing} onChange={onChange} compact /></div>}
  </aside>;
}

function SelectedTablePanel({ table, selectionUnavailable, managementHref, orders, ordersLoading, editing, onChange, compact = false }: { table: ReturnType<typeof toSceneTables>[number] | null; selectionUnavailable: boolean; managementHref: string; orders: { id: string; orderNumber: string; totalAmount: string; status: string }[]; ordersLoading: boolean; editing: boolean; onChange: (id: string, patch: Partial<DraftTable>) => void; compact?: boolean }) {
  if (!table) return <Card className="justify-center border-[#31534a] bg-[#183b35]/70 p-6 text-center text-[#d7e2dc]"><LayoutGrid className="mx-auto mb-3 h-7 w-7 text-[var(--kitchnlive-lime)]" />{selectionUnavailable ? "The selected table is no longer available after the latest refresh." : "Select a table in the scene to view its details."}</Card>;
  const status = TABLE_STATUS_META[table.status];
  const numericChange = (key: "posX" | "posY" | "rotation" | "capacity", value: string) => { const next = Number(value); if (Number.isFinite(next)) onChange(table.id, { [key]: key === "capacity" ? Math.max(1, Math.round(next)) : next }); };
  return <Card className={cn("gap-5 border-[#31534a] bg-[#183b35]/90 text-[var(--kitchnlive-cream)]", compact ? "border-0 bg-transparent p-0 shadow-none" : "p-5")}><div><p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--kitchnlive-lime)]">Selected table</p><h2 className="mt-1 text-xl font-semibold">Table {table.number}</h2>{table.name && <p className="mt-1 text-sm text-[#d7e2dc]">{table.name}</p>}<span className={cn("mt-3 inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold", status.className)}>{status.label}</span></div>
    <dl className="grid gap-3 text-sm"><div className="flex items-center justify-between border-b border-slate-700 pb-3"><dt className="text-slate-400">Table number</dt><dd>{table.number}</dd></div><div className="flex items-center justify-between border-b border-slate-700 pb-3"><dt className="flex items-center gap-1.5 text-slate-400"><Users className="h-3.5 w-3.5" />Capacity</dt><dd>{table.capacity} seats</dd></div>{table.assignedWaiter && <div className="flex items-center justify-between border-b border-slate-700 pb-3"><dt className="text-slate-400">Assigned waiter</dt><dd>{table.assignedWaiter.name}</dd></div>}</dl>
    {editing && <div className="grid grid-cols-2 gap-3 border-t border-slate-700 pt-4"><Field label="X" value={table.posX} onChange={(value) => numericChange("posX", value)} /><Field label="Y" value={table.posY} onChange={(value) => numericChange("posY", value)} /><Field label="Rotation" value={table.rotation} onChange={(value) => numericChange("rotation", value)} /><Field label="Seats" value={table.capacity} min={1} onChange={(value) => numericChange("capacity", value)} /><label className="col-span-2 grid gap-1.5 text-sm"><span className="text-slate-300">Shape</span><select value={table.shape} onChange={(event) => onChange(table.id, { shape: event.target.value as DraftTable["shape"] })} className="h-9 rounded-lg border border-slate-600 bg-slate-950 px-2 text-sm"><option value="square">Square</option><option value="round">Round</option><option value="rect">Rectangle</option></select></label></div>}
    {!editing && <div><p className="mb-2 flex items-center gap-2 text-sm font-semibold"><ChefHat className="h-4 w-4 text-cyan-200" />Active orders{!ordersLoading && <span className="text-slate-400">({orders.length})</span>}</p>{ordersLoading ? <Skeleton className="h-12 bg-slate-800" /> : orders.length === 0 ? <p className="text-sm text-slate-400">No open orders for this table.</p> : <div className="space-y-2">{orders.map((order) => <Link key={order.id} href={`/orders?orderId=${order.id}`} className="block rounded-lg border border-slate-700 p-3 text-sm transition hover:border-cyan-400/60 hover:bg-slate-800"><span className="font-semibold">#{order.orderNumber}</span><span className="float-right text-slate-300">{order.status}</span></Link>)}</div>}</div>}
    <Button variant="outline" className="min-h-11 border-[#4c7067] bg-transparent text-[var(--kitchnlive-cream)] hover:bg-[#31534a] hover:text-[var(--kitchnlive-cream)]" render={<Link href={managementHref} />}>Open table management</Button>
  </Card>;
}

function Field({ label, value, min, onChange }: { label: string; value: number; min?: number; onChange: (value: string) => void }) {
  return <label className="grid gap-1.5 text-sm"><span className="text-slate-300">{label}</span><Input type="number" min={min} value={value} onChange={(event) => onChange(event.target.value)} className="border-slate-600 bg-slate-950 text-slate-100" /></label>;
}
