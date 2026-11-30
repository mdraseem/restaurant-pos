"use client";

import type { FloorLayoutDocumentDto } from "@nodedr-restaurant/types";
import {
  AlertTriangle,
  Crosshair,
  Edit3,
  Grid3X3,
  Hand,
  Minus,
  MousePointer2,
  PencilLine,
  Plus,
  Save,
  Trash2,
  Undo2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { useBranch } from "@/hooks/use-branch";
import { useFloorLayout, useSaveFloorLayout } from "@/hooks/use-floor-layout";
import { useFloors } from "@/hooks/use-tables";
import { ApiError } from "@/lib/api";
import {
  deleteOpening,
  deleteWall,
  openingIssues,
  replaceWallEndpoint,
  resizeWall,
  snapPoint,
  updateWall,
  updateOpening,
  updateObject,
  deleteObject,
  wallLength,
  wallOffsetAtPoint,
  wallPointAtOffset,
  type CounterObject,
  type ZoneObject,
  type LayoutPoint,
  type OpeningObject,
  type WallObject,
} from "@/lib/floor-planner";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/toast";

type PlannerMode = "view" | "edit";
type Tool = "select" | "wall" | "door" | "window" | "counter" | "zone";
type Dragging =
  | {
      kind: "wall";
      wallId: string;
      endpoint: "start" | "end";
      pointerId: number;
    }
  | { kind: "opening"; openingId: string; pointerId: number }
  | { kind: "counter"; counterId: string; pointerId: number }
  | { kind: "zone"; zoneId: string; pointerId: number; origin: LayoutPoint; polygon: ZoneObject["polygon"] }
  | null;
type Viewport = { width: number; height: number };

const EMPTY_DOCUMENT: FloorLayoutDocumentDto = {
  schemaVersion: 1,
  canvas: { minX: 0, minY: 0, width: 600, height: 320, gridSize: 20 },
  calibration: {
    status: "UNSET",
    logicalUnitsPerMetre: null,
    source: "LEGACY_UNVERIFIED",
    measuredAt: null,
  },
  objects: [],
};

const cloneDocument = (document: FloorLayoutDocumentDto) =>
  structuredClone(document);
const isWall = (
  object: FloorLayoutDocumentDto["objects"][number],
): object is WallObject => object.kind === "WALL";
const isOpening = (
  object: FloorLayoutDocumentDto["objects"][number],
): object is OpeningObject => object.kind === "OPENING";
const isCounter = (
  object: FloorLayoutDocumentDto["objects"][number],
): object is CounterObject => object.kind === "COUNTER";
const isZone = (
  object: FloorLayoutDocumentDto["objects"][number],
): object is ZoneObject => object.kind === "ZONE";

export function FloorPlannerPreview() {
  const { branchId } = useBranch();
  const { data: userData, isLoading: userLoading } = useCurrentUser();
  const canView = hasPermission(userData?.user, "tables.view");
  const canManage = hasPermission(userData?.user, "tables.manage");
  const { data: floors, isLoading: floorsLoading } = useFloors(branchId);
  const [floorId, setFloorId] = useState<string | null>(null);
  const activeFloorId = floorId ?? floors?.[0]?.id ?? null;
  const layout = useFloorLayout(branchId, activeFloorId);
  const save = useSaveFloorLayout(branchId, activeFloorId);
  const [mode, setMode] = useState<PlannerMode>("view");
  const [tool, setTool] = useState<Tool>("select");
  const [draft, setDraft] = useState<FloorLayoutDocumentDto | null>(null);
  const [baseline, setBaseline] = useState<FloorLayoutDocumentDto | null>(null);
  const [selectedWallId, setSelectedWallId] = useState<string | null>(null);
  const [selectedOpeningId, setSelectedOpeningId] = useState<string | null>(
    null,
  );
  const [selectedCounterId, setSelectedCounterId] = useState<string | null>(null);
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [snap, setSnap] = useState(true);

  const document = draft ?? layout.data?.document ?? EMPTY_DOCUMENT;

  const resetFromServer = () => {
    setDraft(null);
    setBaseline(null);
    setSelectedWallId(null);
    setSelectedOpeningId(null);
    setSelectedCounterId(null);
    setSelectedZoneId(null);
  };
  const unsaved =
    !!draft && !!baseline && JSON.stringify(draft) !== JSON.stringify(baseline);
  const tables = layout.data?.tables ?? [];
  const selectedWall = document.objects.find(
    (object) => object.id === selectedWallId && isWall(object),
  ) as WallObject | undefined;
  const selectedOpening = document.objects.find(
    (object) => object.id === selectedOpeningId && isOpening(object),
  ) as OpeningObject | undefined;
  const selectedCounter = document.objects.find(
    (object) => object.id === selectedCounterId && isCounter(object),
  ) as CounterObject | undefined;
  const selectedZone = document.objects.find((object) => object.id === selectedZoneId && isZone(object)) as ZoneObject | undefined;

  const enterEdit = () => {
    if (!canManage || !layout.data) return;
    const next = cloneDocument(layout.data.document ?? EMPTY_DOCUMENT);
    setDraft(next);
    setBaseline(cloneDocument(next));
    setMode("edit");
    setTool("select");
  };
  const cancel = () => {
    resetFromServer();
    setMode("view");
    setTool("select");
  };
  const saveDraft = async () => {
    if (!draft || !layout.data || !unsaved) return;
    const issues = openingIssues(draft);
    if (issues.length) {
      toast.error(`Correct opening geometry before saving: ${issues[0]}`);
      return;
    }
    try {
      const result = await save.mutateAsync({
        revision: layout.data.revision,
        payload: {
          document: draft,
          tableGeometry: [],
          reason: "Floor planner walls",
        },
      });
      const next = cloneDocument(result.document);
      setDraft(next);
      setBaseline(cloneDocument(next));
      setMode("view");
      toast.success("Floor plan saved");
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        toast.error(
          "This floor plan changed elsewhere. Your draft is preserved; reload before saving again.",
        );
        return;
      }
      toast.error(
        error instanceof ApiError
          ? error.message
          : "Floor plan could not be saved",
      );
    }
  };
  const updateSelectedWall = (
    wallId: string,
    update: (wall: WallObject) => WallObject,
  ) =>
    setDraft((current) =>
      current ? updateWall(current, wallId, update) : current,
    );
  const deleteSelectedWall = () => {
    if (!selectedWallId) return;
    setDraft((current) =>
      current ? deleteWall(current, selectedWallId) : current,
    );
    setSelectedWallId(null);
  };
  const updateSelectedOpening = (
    openingId: string,
    update: (opening: OpeningObject) => OpeningObject,
  ) =>
    setDraft((current) =>
      current ? updateOpening(current, openingId, update) : current,
    );
  const deleteSelectedOpening = () => {
    if (!selectedOpeningId) return;
    setDraft((current) =>
      current ? deleteOpening(current, selectedOpeningId) : current,
    );
    setSelectedOpeningId(null);
  };
  const updateSelectedCounter = (
    counterId: string,
    update: (counter: CounterObject) => CounterObject,
  ) =>
    setDraft((current) =>
      current ? updateObject<CounterObject>(current, counterId, update) : current,
    );
  const deleteSelectedCounter = () => {
    if (!selectedCounterId) return;
    setDraft((current) => current ? deleteObject(current, selectedCounterId) : current);
    setSelectedCounterId(null);
  };
  const updateSelectedZone = (zoneId: string, update: (zone: ZoneObject) => ZoneObject) => setDraft((current) => current ? updateObject<ZoneObject>(current, zoneId, update) : current);
  const deleteSelectedZone = () => { if (!selectedZoneId) return; setDraft((current) => current ? deleteObject(current, selectedZoneId) : current); setSelectedZoneId(null); };

  if (userLoading || floorsLoading || layout.isLoading)
    return (
      <Skeleton className="h-[42rem] rounded-[var(--kitchnlive-radius)]" />
    );
  if (!canView)
    return (
      <Card className="items-center gap-3 p-10 text-center">
        <AlertTriangle className="size-7 text-warning" />
        <h1 className="font-semibold">Floor planner unavailable</h1>
        <p className="max-w-md text-sm text-muted-foreground">
          Your account does not have permission to view table layouts for this
          branch.
        </p>
      </Card>
    );
  if (layout.isError)
    return (
      <Card className="items-center gap-3 p-10 text-center">
        <AlertTriangle className="size-7 text-destructive" />
        <h1 className="font-semibold">Floor plan could not load</h1>
        <Button variant="outline" onClick={() => void layout.refetch()}>
          Try again
        </Button>
      </Card>
    );
  if (!floors?.length || !activeFloorId)
    return (
      <Card className="p-10 text-center">
        <h1 className="font-semibold">No floor is available</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Create a floor from table management before planning its architecture.
        </p>
      </Card>
    );

  return (
    <section className="mx-auto max-w-[96rem] font-[family-name:var(--kitchnlive-font-sans)] text-[var(--kitchnlive-ink)]">
      <header className="mb-4 flex flex-col gap-4 rounded-[var(--kitchnlive-radius)] border border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-cream)] p-4 shadow-[var(--kitchnlive-shadow)] lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-xs font-bold tracking-[0.18em] text-[var(--kitchnlive-green)] uppercase">
            Kitchnlive · floor planner preview
          </p>
          <h1 className="mt-1 font-[family-name:var(--kitchnlive-font-display)] text-3xl font-semibold">
            Architectural floor editor
          </h1>
          <p className="mt-1 text-sm text-[var(--kitchnlive-muted)]">
            Walls share the saved floor-layout document. Tables remain in their
            existing logical coordinates.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="planner-floor">
            Floor
          </label>
          <select
            id="planner-floor"
            value={activeFloorId}
            disabled={unsaved}
            onChange={(event) => {
              setFloorId(event.target.value);
              setDraft(null);
              setBaseline(null);
              setSelectedWallId(null);
              setSelectedOpeningId(null);
              setSelectedCounterId(null);
              setSelectedZoneId(null);
            }}
            className="h-10 rounded-[var(--kitchnlive-radius-sm)] border border-[var(--kitchnlive-border)] bg-white px-3 text-sm disabled:opacity-60"
          >
            {floors.map((floor) => (
              <option key={floor.id} value={floor.id}>
                {floor.name}
              </option>
            ))}
          </select>
          {mode === "view" && canManage && (
            <Button
              onClick={enterEdit}
              className="bg-[var(--kitchnlive-green)] text-[var(--kitchnlive-cream)] hover:bg-[var(--kitchnlive-deep-green)]"
            >
              <Edit3 />
              Edit floor
            </Button>
          )}
          {mode === "edit" && (
            <>
              <Button
                variant="outline"
                onClick={cancel}
                disabled={save.isPending}
              >
                <Undo2 />
                Cancel
              </Button>
              <Button
                onClick={() => void saveDraft()}
                disabled={!unsaved || save.isPending}
                className="bg-[var(--kitchnlive-green)] text-[var(--kitchnlive-cream)] hover:bg-[var(--kitchnlive-deep-green)]"
              >
                <Save />
                {save.isPending ? "Saving…" : "Save"}
              </Button>
            </>
          )}
        </div>
      </header>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[var(--kitchnlive-radius-sm)] border border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-paper)] px-4 py-3 text-sm">
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "rounded-full px-2.5 py-1 text-xs font-bold",
              mode === "edit"
                ? "bg-[var(--kitchnlive-lime)] text-[var(--kitchnlive-ink)]"
                : "bg-white text-[var(--kitchnlive-muted)]",
            )}
          >
            {mode === "edit"
              ? unsaved
                ? "Unsaved changes"
                : "Edit mode"
              : "View mode"}
          </span>
          <span className="text-[var(--kitchnlive-muted)]">
            {document.calibration.status === "CALIBRATED"
              ? "Calibrated logical units"
              : "Uncalibrated logical coordinates — not metres"}
          </span>
        </div>
        {mode === "edit" && (
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              aria-pressed={tool === "select"}
              onClick={() => setTool("select")}
            >
              <MousePointer2 />
              Select
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-pressed={tool === "wall"}
              onClick={() => setTool("wall")}
              className={
                tool === "wall"
                  ? "border-[var(--kitchnlive-green)] text-[var(--kitchnlive-green)]"
                  : undefined
              }
            >
              <PencilLine />
              Draw wall
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-pressed={tool === "door"}
              onClick={() => setTool("door")}
              className={
                tool === "door"
                  ? "border-[var(--kitchnlive-lime)] bg-[var(--kitchnlive-green)] text-[var(--kitchnlive-cream)] shadow-[0_0_0_2px_var(--kitchnlive-lime)] hover:bg-[var(--kitchnlive-deep-green)] hover:text-[var(--kitchnlive-cream)]"
                  : undefined
              }
            >
              Door
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-pressed={tool === "window"}
              onClick={() => setTool("window")}
              className={
                tool === "window"
                  ? "border-[var(--kitchnlive-lime)] bg-[var(--kitchnlive-green)] text-[var(--kitchnlive-cream)] shadow-[0_0_0_2px_var(--kitchnlive-lime)] hover:bg-[var(--kitchnlive-deep-green)] hover:text-[var(--kitchnlive-cream)]"
                  : undefined
              }
            >
              Window
            </Button>
            <Button size="sm" variant="outline" aria-pressed={tool === "counter"} onClick={() => setTool("counter")} className={tool === "counter" ? "border-[var(--kitchnlive-lime)] bg-[var(--kitchnlive-green)] text-[var(--kitchnlive-cream)]" : undefined}>
              Counter
            </Button>
            <Button size="sm" variant="outline" aria-pressed={tool === "zone"} onClick={() => setTool("zone")} className={tool === "zone" ? "border-[var(--kitchnlive-lime)] bg-[var(--kitchnlive-green)] text-[var(--kitchnlive-cream)]" : undefined}>Zone</Button>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={snap}
                onChange={(event) => setSnap(event.target.checked)}
                className="size-4 accent-[var(--kitchnlive-green)]"
              />
              Snap ({document.canvas.gridSize})
            </label>
          </div>
        )}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <PlannerCanvas
          document={document}
          tables={tables}
          editing={mode === "edit"}
          tool={tool}
          snap={snap}
          selectedWallId={selectedWallId}
          selectedOpeningId={selectedOpeningId}
          selectedCounterId={selectedCounterId}
          selectedZoneId={selectedZoneId}
          onSelectWall={(wallId) => {
            setSelectedWallId(wallId);
            if (wallId) setSelectedOpeningId(null);
          }}
          onSelectOpening={(openingId) => {
            setSelectedOpeningId(openingId);
            if (openingId) setSelectedWallId(null);
          }}
          onSelectCounter={(counterId) => { setSelectedCounterId(counterId); if (counterId) { setSelectedWallId(null); setSelectedOpeningId(null); } }}
          onSelectZone={(zoneId) => { setSelectedZoneId(zoneId); if (zoneId) { setSelectedWallId(null); setSelectedOpeningId(null); setSelectedCounterId(null); } }}
          onChangeDocument={setDraft}
          onToolChange={setTool}
        />
        <WallInspector
          wall={selectedWall}
          opening={selectedOpening}
          counter={selectedCounter}
          zone={selectedZone}
          editing={mode === "edit"}
          onChange={(update) =>
            selectedWall && updateSelectedWall(selectedWall.id, update)
          }
          onDelete={deleteSelectedWall}
          onOpeningChange={(update) =>
            selectedOpening && updateSelectedOpening(selectedOpening.id, update)
          }
          onOpeningDelete={deleteSelectedOpening}
          onCounterChange={(update) => selectedCounter && updateSelectedCounter(selectedCounter.id, update)}
          onCounterDelete={deleteSelectedCounter}
          onZoneChange={(update) => selectedZone && updateSelectedZone(selectedZone.id, update)}
          onZoneDelete={deleteSelectedZone}
        />
      </div>
    </section>
  );
}

function PlannerCanvas({
  document,
  tables,
  editing,
  tool,
  snap,
  selectedWallId,
  selectedOpeningId,
  selectedCounterId,
  selectedZoneId,
  onSelectWall,
  onSelectOpening,
  onSelectCounter,
  onSelectZone,
  onChangeDocument,
  onToolChange,
}: {
  document: FloorLayoutDocumentDto;
  tables: {
    id: string;
    number: string;
    name: string | null;
    posX: number;
    posY: number;
    width: number;
    height: number;
    rotation: number;
    shape: string;
    status: string;
  }[];
  editing: boolean;
  tool: Tool;
  snap: boolean;
  selectedWallId: string | null;
  selectedOpeningId: string | null;
  selectedCounterId: string | null;
  selectedZoneId: string | null;
  onSelectWall: (id: string | null) => void;
  onSelectOpening: (id: string | null) => void;
  onSelectCounter: (id: string | null) => void;
  onSelectZone: (id: string | null) => void;
  onChangeDocument: (document: FloorLayoutDocumentDto) => void;
  onToolChange: (tool: Tool) => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<Viewport>({
    width: 900,
    height: 620,
  });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState<{
    pointerId: number;
    x: number;
    y: number;
    panX: number;
    panY: number;
  } | null>(null);
  const [dragging, setDragging] = useState<Dragging>(null);
  const [drawingStart, setDrawingStart] = useState<LayoutPoint | null>(null);
  const [guide, setGuide] = useState<LayoutPoint | null>(null);
  const [placementWarning, setPlacementWarning] = useState<string | null>(null);
  const walls = document.objects.filter(isWall);
  const openings = document.objects.filter(isOpening);
  const counters = document.objects.filter(isCounter);
  const zones = document.objects.filter(isZone);
  const geometryIssues = openingIssues(document);
  const invalidOpeningIds = new Set(
    geometryIssues.map((issue) => issue.split(":")[0]),
  );
  const extent = useMemo(() => {
    const points = [
      ...tables.flatMap((table) => [
        { x: table.posX, y: table.posY },
        { x: table.posX + table.width, y: table.posY + table.height },
      ]),
      ...walls.flatMap((wall) => [wall.start, wall.end]),
    ];
    const minX =
      Math.min(document.canvas.minX, ...points.map((point) => point.x)) - 60;
    const minY =
      Math.min(document.canvas.minY, ...points.map((point) => point.y)) - 60;
    const maxX =
      Math.max(
        document.canvas.minX + document.canvas.width,
        ...points.map((point) => point.x),
      ) + 60;
    const maxY =
      Math.max(
        document.canvas.minY + document.canvas.height,
        ...points.map((point) => point.y),
      ) + 60;
    return {
      minX,
      minY,
      maxX,
      maxY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };
  }, [document, tables, walls]);
  const scale =
    Math.min(
      (viewport.width - 80) / extent.width,
      (viewport.height - 80) / extent.height,
    ) * zoom;
  const toScreen = (point: LayoutPoint) => ({
    x:
      viewport.width / 2 +
      pan.x +
      (point.x - (extent.minX + extent.width / 2)) * scale,
    y:
      viewport.height / 2 +
      pan.y +
      (point.y - (extent.minY + extent.height / 2)) * scale,
  });
  const toLayout = (event: React.PointerEvent) => {
    const rect = stageRef.current!.getBoundingClientRect();
    return snapPoint(
      {
        x:
          extent.minX +
          extent.width / 2 +
          (event.clientX - rect.left - viewport.width / 2 - pan.x) / scale,
        y:
          extent.minY +
          extent.height / 2 +
          (event.clientY - rect.top - viewport.height / 2 - pan.y) / scale,
      },
      document.canvas.gridSize,
      snap,
    );
  };
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const update = () =>
      setViewport({ width: stage.clientWidth, height: stage.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);
  const align = (point: LayoutPoint) => {
    const endpoints = walls.flatMap((wall) => [wall.start, wall.end]);
    const closeX = endpoints.some(
      (candidate) =>
        Math.abs(candidate.x - point.x) < document.canvas.gridSize / 2,
    );
    const closeY = endpoints.some(
      (candidate) =>
        Math.abs(candidate.y - point.y) < document.canvas.gridSize / 2,
    );
    return { x: closeX ? point.x : null, y: closeY ? point.y : null };
  };
  const updateEndpoint = (
    wallId: string,
    endpoint: "start" | "end",
    point: LayoutPoint,
  ) =>
    onChangeDocument(
      updateWall(document, wallId, (wall) =>
        replaceWallEndpoint(wall, endpoint, point),
      ),
    );
  const placeOpening = (wall: WallObject, event: React.PointerEvent) => {
    if (!editing || (tool !== "door" && tool !== "window")) return;
    const width = document.canvas.gridSize * 2;
    const opening: OpeningObject = {
      id: `opening_${crypto.randomUUID().replaceAll("-", "").slice(0, 18)}`,
      kind: "OPENING",
      openingType: tool === "door" ? "DOOR" : "WINDOW",
      wallId: wall.id,
      offset: wallOffsetAtPoint(wall, toLayout(event)),
      width,
      swing: tool === "door" ? "LEFT" : "NONE",
    };
    const next = { ...document, objects: [...document.objects, opening] };
    const issues = openingIssues(next);
    if (issues.length) {
      setPlacementWarning(`Opening not placed: ${issues[0]}`);
      return;
    }
    setPlacementWarning(null);
    onChangeDocument(next);
    onSelectOpening(opening.id);
  };
  return (
    <div className="overflow-hidden rounded-[var(--kitchnlive-radius)] border border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-ink)] shadow-[var(--kitchnlive-shadow)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/15 bg-[var(--kitchnlive-deep-green)] px-4 py-3 text-[var(--kitchnlive-cream)]">
        <span className="flex items-center gap-2 text-xs font-bold tracking-[0.14em] uppercase">
          <Grid3X3 className="size-4 text-[var(--kitchnlive-lime)]" />
          Logical grid
        </span>
        <div className="flex items-center gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={() => setZoom((value) => Math.max(0.35, value - 0.2))}
            className="text-white hover:bg-white/10"
          >
            <Minus />
          </Button>
          <span className="min-w-12 text-center text-xs tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={() => setZoom((value) => Math.min(3, value + 0.2))}
            className="text-white hover:bg-white/10"
          >
            <Plus />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            className="text-white hover:bg-white/10"
          >
            <Crosshair />
            Fit
          </Button>
        </div>
      </div>
      <div
        ref={stageRef}
        className={cn(
          "relative h-[clamp(24rem,calc(100dvh-20rem),42rem)] min-h-0 touch-none overflow-hidden",
          editing && tool !== "select" ? "cursor-crosshair" : "cursor-grab",
        )}
        style={{
          backgroundImage:
            "linear-gradient(rgb(184 223 91 / .16) 1px,transparent 1px),linear-gradient(90deg,rgb(184 223 91 / .16) 1px,transparent 1px)",
          backgroundSize: `${Math.max(8, document.canvas.gridSize * scale)}px ${Math.max(8, document.canvas.gridSize * scale)}px`,
          backgroundPosition: `${viewport.width / 2 + pan.x - (extent.minX + extent.width / 2) * scale}px ${viewport.height / 2 + pan.y - (extent.minY + extent.height / 2) * scale}px`,
        }}
        onPointerDown={(event) => {
          if (event.target !== event.currentTarget) return;
          const point = toLayout(event);
          if (editing && tool === "wall") {
            if (drawingStart) {
              const wall: WallObject = {
                id: `wall_${crypto.randomUUID().replaceAll("-", "").slice(0, 18)}`,
                kind: "WALL",
                start: drawingStart,
                end: point,
                thickness: 12,
                height: 260,
                material: "PAINT",
              };
              onChangeDocument({
                ...document,
                objects: [...document.objects, wall],
              });
              onSelectWall(wall.id);
              setDrawingStart(null);
              onToolChange("select");
            } else setDrawingStart(point);
            return;
          }
          if (editing && tool === "counter") {
            const counter: CounterObject = { id: `counter_${crypto.randomUUID().replaceAll("-", "").slice(0, 18)}`, kind: "COUNTER", fixtureType: "SERVICE_COUNTER", transform: { ...point, rotation: 0 }, dimensions: { width: document.canvas.gridSize * 4, height: document.canvas.gridSize * 2 }, label: "Counter" };
            onChangeDocument({ ...document, objects: [...document.objects, counter] });
            onSelectCounter(counter.id);
            onToolChange("select");
            return;
          }
          if (editing && tool === "zone") {
            const width = document.canvas.gridSize * 6;
            const height = document.canvas.gridSize * 4;
            const zone: ZoneObject = { id: `zone_${crypto.randomUUID().replaceAll("-", "").slice(0, 18)}`, kind: "ZONE", zoneType: "SERVICE", label: "Service zone", color: "#11795f", polygon: [{ x: point.x, y: point.y }, { x: point.x + width, y: point.y }, { x: point.x + width, y: point.y + height }, { x: point.x, y: point.y + height }] };
            onChangeDocument({ ...document, objects: [...document.objects, zone] });
            onSelectZone(zone.id);
            onToolChange("select");
            return;
          }
          event.currentTarget.setPointerCapture(event.pointerId);
          setPanning({
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            panX: pan.x,
            panY: pan.y,
          });
          onSelectWall(null);
        }}
        onPointerMove={(event) => {
          const point = toLayout(event);
          setGuide(point);
          if (dragging?.pointerId === event.pointerId) {
            if (dragging.kind === "wall")
              updateEndpoint(dragging.wallId, dragging.endpoint, point);
            else if (dragging.kind === "counter") {
              onChangeDocument(updateObject<CounterObject>(document, dragging.counterId, (counter) => ({ ...counter, transform: { ...counter.transform, x: point.x, y: point.y } })));
            }
            else if (dragging.kind === "zone") {
              const delta = { x: point.x - dragging.origin.x, y: point.y - dragging.origin.y };
              onChangeDocument(updateObject<ZoneObject>(document, dragging.zoneId, (zone) => ({ ...zone, polygon: dragging.polygon.map((vertex) => ({ x: vertex.x + delta.x, y: vertex.y + delta.y })) })));
            }
            else {
              const opening = openings.find(
                (candidate) => candidate.id === dragging.openingId,
              );
              const wall = opening
                ? walls.find((candidate) => candidate.id === opening.wallId)
                : undefined;
              if (opening && wall)
                onChangeDocument(
                  updateOpening(document, opening.id, (current) => ({
                    ...current,
                    offset: wallOffsetAtPoint(wall, point),
                  })),
                );
            }
            return;
          }
          if (panning?.pointerId === event.pointerId)
            setPan({
              x: panning.panX + event.clientX - panning.x,
              y: panning.panY + event.clientY - panning.y,
            });
        }}
        onPointerUp={(event) => {
          if (panning?.pointerId === event.pointerId) {
            event.currentTarget.releasePointerCapture(event.pointerId);
            setPanning(null);
          }
          if (dragging?.pointerId === event.pointerId) setDragging(null);
        }}
        onPointerCancel={() => {
          setPanning(null);
          setDragging(null);
        }}
      >
        {guide &&
          (() => {
            const guidance = align(guide);
            const point = toScreen(guide);
            return (
              <>
                {guidance.x !== null && (
                  <div
                    className="pointer-events-none absolute inset-y-0 w-px bg-[var(--kitchnlive-lime)]/80"
                    style={{ left: point.x }}
                  />
                )}
                {guidance.y !== null && (
                  <div
                    className="pointer-events-none absolute inset-x-0 h-px bg-[var(--kitchnlive-lime)]/80"
                    style={{ top: point.y }}
                  />
                )}
              </>
            );
          })()}
        {walls.map((wall) => {
          const start = toScreen(wall.start);
          const end = toScreen(wall.end);
          const length = Math.hypot(end.x - start.x, end.y - start.y);
          const angle =
            (Math.atan2(end.y - start.y, end.x - start.x) * 180) / Math.PI;
          const selected = selectedWallId === wall.id;
          return (
            <div key={wall.id}>
              <button
                type="button"
                aria-label={`Wall ${wall.id}`}
                onPointerDown={(event) => {
                  event.stopPropagation();
                  if (editing && (tool === "door" || tool === "window")) {
                    placeOpening(wall, event);
                    return;
                  }
                  onSelectWall(wall.id);
                }}
                className={cn(
                  "absolute z-10 origin-left rounded-full transition",
                  selected
                    ? "bg-[var(--kitchnlive-lime)] shadow-[0_0_0_2px_var(--kitchnlive-cream)]"
                    : "bg-[var(--kitchnlive-cream)]/90 hover:bg-[var(--kitchnlive-lime)]",
                )}
                style={{
                  left: start.x,
                  top: start.y,
                  width: length,
                  height: Math.max(6, wall.thickness * scale),
                  transform: `translateY(-50%) rotate(${angle}deg)`,
                }}
              />
              {editing &&
                selected &&
                (["start", "end"] as const).map((endpoint) => {
                  const point = toScreen(wall[endpoint]);
                  return (
                    <button
                      key={endpoint}
                      type="button"
                      aria-label={`Move wall ${endpoint}`}
                      onPointerDown={(event) => {
                        event.stopPropagation();
                        event.currentTarget.setPointerCapture(event.pointerId);
                        setDragging({
                          kind: "wall",
                          wallId: wall.id,
                          endpoint,
                          pointerId: event.pointerId,
                        });
                      }}
                      className="absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--kitchnlive-ink)] bg-[var(--kitchnlive-lime)] shadow"
                      style={{ left: point.x, top: point.y }}
                    />
                  );
                })}
            </div>
          );
        })}
        {zones.map((zone) => {
          const xs = zone.polygon.map((point) => point.x); const ys = zone.polygon.map((point) => point.y);
          const topLeft = toScreen({ x: Math.min(...xs), y: Math.min(...ys) });
          const bottomRight = toScreen({ x: Math.max(...xs), y: Math.max(...ys) });
          return <button key={zone.id} type="button" onPointerDown={(event) => { event.stopPropagation(); onSelectZone(zone.id); if (!editing) return; event.currentTarget.setPointerCapture(event.pointerId); setDragging({ kind: "zone", zoneId: zone.id, pointerId: event.pointerId, origin: toLayout(event), polygon: zone.polygon }); }} className={cn("absolute z-0 border-2 border-dashed border-[var(--kitchnlive-lime)] bg-[var(--kitchnlive-green)]/20 text-xs font-bold text-[var(--kitchnlive-cream)]", selectedZoneId === zone.id && "ring-2 ring-[var(--kitchnlive-cream)] ring-offset-2 ring-offset-[var(--kitchnlive-ink)]")} style={{ left: topLeft.x, top: topLeft.y, width: Math.max(24, bottomRight.x - topLeft.x), height: Math.max(24, bottomRight.y - topLeft.y) }}>{zone.label}</button>;
        })}
        {openings.map((opening) => {
          const wall = walls.find((candidate) => candidate.id === opening.wallId);
          if (!wall) return null;
          const start = toScreen(wallPointAtOffset(wall, opening.offset));
          const end = toScreen(
            wallPointAtOffset(wall, opening.offset + opening.width),
          );
          const length = Math.max(10, Math.hypot(end.x - start.x, end.y - start.y));
          const angle =
            (Math.atan2(end.y - start.y, end.x - start.x) * 180) / Math.PI;
          const selected = selectedOpeningId === opening.id;
          const invalid = invalidOpeningIds.has(opening.id);
          const openingHeight = Math.max(14, wall.thickness * scale + 10);
          const symbolStroke = Math.max(2, Math.min(4, 1.5 + scale));
          const isDoor = opening.openingType === "DOOR";
          return (
            <button
              key={opening.id}
              type="button"
              aria-label={`${opening.openingType.toLowerCase()} on wall ${wall.id}`}
              disabled={!editing}
              onPointerDown={(event) => {
                event.stopPropagation();
                if (!editing || tool !== "select") return;
                event.currentTarget.setPointerCapture(event.pointerId);
                onSelectOpening(opening.id);
                setDragging({
                  kind: "opening",
                  openingId: opening.id,
                  pointerId: event.pointerId,
                });
              }}
              className={cn(
                "group absolute origin-left rounded-sm transition-[filter,box-shadow] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--kitchnlive-lime)]",
                editing ? "cursor-pointer" : "cursor-default",
                selected && "ring-2 ring-[var(--kitchnlive-lime)] ring-offset-2 ring-offset-[var(--kitchnlive-ink)]",
                invalid && "ring-2 ring-destructive ring-offset-2 ring-offset-[var(--kitchnlive-ink)]",
              )}
              style={{
                left: start.x,
                top: start.y,
                width: length,
                height: openingHeight,
                transform: `translateY(-50%) rotate(${angle}deg)`,
              }}
            >
              <span className="absolute inset-0 rounded-sm bg-[var(--kitchnlive-ink)]" />
              {isDoor ? (
                opening.swing === "RIGHT" ? (
                  <>
                    <span
                      className="absolute right-0 bottom-1/2 w-full origin-right -rotate-[42deg] rounded-full bg-[var(--kitchnlive-lime)]"
                      style={{ height: symbolStroke }}
                    />
                    <span
                      className="absolute right-0 bottom-1/2 size-[min(3.5rem,100%)] rounded-tr-full border-[var(--kitchnlive-lime)]"
                      style={{ borderTopWidth: symbolStroke, borderRightWidth: symbolStroke }}
                    />
                  </>
                ) : opening.swing === "SLIDING" ? (
                  <span
                    className="absolute inset-y-1 left-1/2 -translate-x-1/2 bg-[var(--kitchnlive-lime)] shadow-[-0.6rem_0_0_var(--kitchnlive-green),0.6rem_0_0_var(--kitchnlive-green)]"
                    style={{ width: symbolStroke }}
                  />
                ) : (
                  <>
                    <span
                      className="absolute bottom-1/2 left-0 w-full origin-left rotate-[42deg] rounded-full bg-[var(--kitchnlive-lime)]"
                      style={{ height: symbolStroke }}
                    />
                    <span
                      className="absolute bottom-1/2 left-0 size-[min(3.5rem,100%)] rounded-tl-full border-[var(--kitchnlive-lime)]"
                      style={{ borderTopWidth: symbolStroke, borderLeftWidth: symbolStroke }}
                    />
                  </>
                )
              ) : (
                <span
                  className="absolute inset-y-0.5 inset-x-1 rounded-sm border-[var(--kitchnlive-cream)] bg-[var(--kitchnlive-green)]/85"
                  style={{ borderWidth: symbolStroke }}
                >
                  <span
                    className="absolute inset-y-0 left-1/2 -translate-x-1/2 bg-[var(--kitchnlive-lime)]"
                    style={{ width: symbolStroke }}
                  />
                </span>
              )}
              <span className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--kitchnlive-cream)]/95 px-1 font-mono text-[8px] font-black text-[var(--kitchnlive-ink)] opacity-0 shadow-sm transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                {isDoor ? "D" : "W"}
              </span>
              {selected && (
                <>
                  <span className="pointer-events-none absolute left-0 top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--kitchnlive-cream)] bg-[var(--kitchnlive-lime)] shadow" />
                  <span className="pointer-events-none absolute right-0 top-1/2 size-3 translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--kitchnlive-cream)] bg-[var(--kitchnlive-lime)] shadow" />
                </>
              )}
            </button>
          );
        })}
        {counters.map((counter) => {
          const center = toScreen(counter.transform);
          return <button key={counter.id} type="button" onPointerDown={(event) => { event.stopPropagation(); onSelectCounter(counter.id); if (!editing) return; event.currentTarget.setPointerCapture(event.pointerId); setDragging({ kind: "counter", counterId: counter.id, pointerId: event.pointerId }); }} aria-label={counter.label ?? "Counter"} className={cn("absolute z-30 flex items-center justify-center border-2 border-[var(--kitchnlive-lime)] bg-[var(--kitchnlive-green)]/90 px-2 text-xs font-bold text-[var(--kitchnlive-cream)] shadow", selectedCounterId === counter.id && "ring-2 ring-[var(--kitchnlive-cream)] ring-offset-2 ring-offset-[var(--kitchnlive-ink)]")} style={{ left: center.x, top: center.y, width: Math.max(32, counter.dimensions.width * scale), height: Math.max(24, counter.dimensions.height * scale), transform: `translate(-50%,-50%) rotate(${counter.transform.rotation}deg)` }}>{counter.label ?? "Counter"}</button>;
        })}
        {tables.map((table) => {
          const center = toScreen({
            x: table.posX + table.width / 2,
            y: table.posY + table.height / 2,
          });
          return (
            <div
              key={table.id}
              title={`${table.name ?? `Table ${table.number}`} · ${table.status}`}
              className={cn(
                "pointer-events-none absolute flex items-center justify-center border-2 border-[var(--kitchnlive-lime)] bg-[var(--kitchnlive-deep-green)]/95 px-1.5 text-center text-xs font-extrabold tracking-wide text-[var(--kitchnlive-cream)] shadow-[0_0_0_1px_rgb(16_37_33_/_85%)]",
                table.shape === "round" ? "rounded-full" : "rounded-md",
              )}
              style={{
                left: center.x,
                top: center.y,
                width: Math.max(24, table.width * scale),
                height: Math.max(22, table.height * scale),
                transform: `translate(-50%,-50%) rotate(${table.rotation}deg)`,
              }}
            >
              {table.name ?? table.number}
            </div>
          );
        })}
        {drawingStart && (
          <div className="pointer-events-none absolute left-3 top-3 rounded-full bg-[var(--kitchnlive-lime)] px-3 py-1.5 text-xs font-semibold text-[var(--kitchnlive-ink)]">
            Choose the wall end point · Esc cancels
          </div>
        )}
        {(placementWarning || geometryIssues.length > 0) && (
          <div className="pointer-events-none absolute right-3 top-3 max-w-sm rounded-[var(--kitchnlive-radius-sm)] border border-destructive/70 bg-destructive/15 px-3 py-2 text-xs font-semibold text-white">
            {placementWarning ?? `Correct before saving: ${geometryIssues[0]}`}
          </div>
        )}
        <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-1.5 rounded-full bg-black/45 px-3 py-1.5 text-[11px] text-white">
          <Hand className="size-3" />
          Pan empty space ·{" "}
          {editing ? "Select wall endpoints to move" : "View only"}
        </div>
      </div>
    </div>
  );
}

function WallInspector({
  wall,
  opening,
  counter,
  zone,
  editing,
  onChange,
  onDelete,
  onOpeningChange,
  onOpeningDelete,
  onCounterChange,
  onCounterDelete,
  onZoneChange,
  onZoneDelete,
}: {
  wall?: WallObject;
  opening?: OpeningObject;
  counter?: CounterObject;
  zone?: ZoneObject;
  editing: boolean;
  onChange: (update: (wall: WallObject) => WallObject) => void;
  onDelete: () => void;
  onOpeningChange: (update: (opening: OpeningObject) => OpeningObject) => void;
  onOpeningDelete: () => void;
  onCounterChange: (update: (counter: CounterObject) => CounterObject) => void;
  onCounterDelete: () => void;
  onZoneChange: (update: (zone: ZoneObject) => ZoneObject) => void;
  onZoneDelete: () => void;
}) {
  if (zone) {
    const xs = zone.polygon.map((point) => point.x); const ys = zone.polygon.map((point) => point.y);
    const x = Math.min(...xs); const y = Math.min(...ys); const width = Math.max(...xs) - x; const height = Math.max(...ys) - y;
    const rectangle = (nextX: number, nextY: number, nextWidth: number, nextHeight: number) => [{ x: nextX, y: nextY }, { x: nextX + Math.max(1, nextWidth), y: nextY }, { x: nextX + Math.max(1, nextWidth), y: nextY + Math.max(1, nextHeight) }, { x: nextX, y: nextY + Math.max(1, nextHeight) }];
    const numberChange = (value: string, apply: (value: number) => void) => { const next = Number(value); if (Number.isFinite(next)) apply(next); };
    return <Card className="gap-4 border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-cream)] p-5"><div><p className="text-xs font-bold tracking-[0.16em] text-[var(--kitchnlive-green)] uppercase">Zone inspector</p><h2 className="mt-1 font-[family-name:var(--kitchnlive-font-display)] text-xl font-semibold text-[var(--kitchnlive-ink)]">{zone.label}</h2></div><dl className="grid grid-cols-2 gap-2 text-sm text-[var(--kitchnlive-muted)]"><div><dt>Category</dt><dd className="font-mono text-[var(--kitchnlive-ink)]">{zone.zoneType}</dd></div><div><dt>Dimensions</dt><dd className="font-mono text-[var(--kitchnlive-ink)]">{width} × {height}</dd></div></dl>{editing ? <div className="grid gap-3 border-t border-[var(--kitchnlive-border)] pt-4"><label className="grid gap-1 text-sm">Label<Input value={zone.label} onChange={(event) => onZoneChange((current) => ({ ...current, label: event.target.value }))} /></label><label className="grid gap-1 text-sm">Category<select value={zone.zoneType} onChange={(event) => onZoneChange((current) => ({ ...current, zoneType: event.target.value as ZoneObject["zoneType"] }))} className="h-10 rounded-[var(--kitchnlive-radius-sm)] border border-[var(--kitchnlive-border)] bg-white px-3 text-sm">{["KITCHEN","SERVICE","DINING","BAR","WAITING","STORAGE"].map((category) => <option key={category} value={category}>{category}</option>)}</select></label><div className="grid grid-cols-2 gap-2"><label className="grid gap-1 text-sm">X<Input type="number" value={x} onChange={(event) => numberChange(event.target.value, (next) => onZoneChange((current) => ({ ...current, polygon: rectangle(next, y, width, height) })))} /></label><label className="grid gap-1 text-sm">Y<Input type="number" value={y} onChange={(event) => numberChange(event.target.value, (next) => onZoneChange((current) => ({ ...current, polygon: rectangle(x, next, width, height) })))} /></label></div><div className="grid grid-cols-2 gap-2"><label className="grid gap-1 text-sm">Width<Input type="number" min={1} value={width} onChange={(event) => numberChange(event.target.value, (next) => onZoneChange((current) => ({ ...current, polygon: rectangle(x, y, next, height) })))} /></label><label className="grid gap-1 text-sm">Depth<Input type="number" min={1} value={height} onChange={(event) => numberChange(event.target.value, (next) => onZoneChange((current) => ({ ...current, polygon: rectangle(x, y, width, next) })))} /></label></div><Button variant="outline" onClick={onZoneDelete} className="border-destructive/40 text-destructive hover:bg-destructive/10"><Trash2 />Delete zone</Button></div> : <p className="text-sm text-[var(--kitchnlive-deep-green)]">Enter edit mode to change this zone.</p>}</Card>;
  }
  if (counter) {
    const numberChange = (value: string, apply: (value: number) => void) => { const next = Number(value); if (Number.isFinite(next)) apply(next); };
    return <Card className="gap-4 border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-cream)] p-5"><div><p className="text-xs font-bold tracking-[0.16em] text-[var(--kitchnlive-green)] uppercase">Counter inspector</p><h2 className="mt-1 font-[family-name:var(--kitchnlive-font-display)] text-xl font-semibold text-[var(--kitchnlive-ink)]">{counter.label ?? "Counter"}</h2></div><dl className="grid grid-cols-2 gap-2 text-sm text-[var(--kitchnlive-muted)]"><div><dt>Fixture type</dt><dd className="font-mono text-[var(--kitchnlive-ink)]">{counter.fixtureType}</dd></div><div><dt>Dimensions</dt><dd className="font-mono text-[var(--kitchnlive-ink)]">{counter.dimensions.width} × {counter.dimensions.height}</dd></div></dl>{editing ? <div className="grid gap-3 border-t border-[var(--kitchnlive-border)] pt-4"><label className="grid gap-1 text-sm">Label<Input value={counter.label ?? ""} onChange={(event) => onCounterChange((current) => ({ ...current, label: event.target.value }))} /></label><label className="grid gap-1 text-sm">Fixture type<select value={counter.fixtureType} onChange={(event) => onCounterChange((current) => ({ ...current, fixtureType: event.target.value }))} className="h-10 rounded-[var(--kitchnlive-radius-sm)] border border-[var(--kitchnlive-border)] bg-white px-3 text-sm"><option value="SERVICE_COUNTER">Service counter</option><option value="KITCHEN_COUNTER">Kitchen counter</option></select></label><div className="grid grid-cols-2 gap-2"><label className="grid gap-1 text-sm">Width<Input type="number" min={1} value={counter.dimensions.width} onChange={(event) => numberChange(event.target.value, (width) => onCounterChange((current) => ({ ...current, dimensions: { ...current.dimensions, width: Math.max(1, width) } })))} /></label><label className="grid gap-1 text-sm">Depth<Input type="number" min={1} value={counter.dimensions.height} onChange={(event) => numberChange(event.target.value, (height) => onCounterChange((current) => ({ ...current, dimensions: { ...current.dimensions, height: Math.max(1, height) } })))} /></label></div><div className="grid grid-cols-2 gap-2"><label className="grid gap-1 text-sm">X<Input type="number" value={counter.transform.x} onChange={(event) => numberChange(event.target.value, (x) => onCounterChange((current) => ({ ...current, transform: { ...current.transform, x } })))} /></label><label className="grid gap-1 text-sm">Y<Input type="number" value={counter.transform.y} onChange={(event) => numberChange(event.target.value, (y) => onCounterChange((current) => ({ ...current, transform: { ...current.transform, y } })))} /></label></div><label className="grid gap-1 text-sm">Rotation<Input type="number" value={counter.transform.rotation} onChange={(event) => numberChange(event.target.value, (rotation) => onCounterChange((current) => ({ ...current, transform: { ...current.transform, rotation } })))} /></label><Button variant="outline" onClick={onCounterDelete} className="border-destructive/40 text-destructive hover:bg-destructive/10"><Trash2 />Delete counter</Button></div> : <p className="text-sm text-[var(--kitchnlive-deep-green)]">Enter edit mode to move or change this counter.</p>}</Card>;
  }
  if (opening)
    return (
      <Card className="gap-4 border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-cream)] p-5">
        <div>
          <p className="text-xs font-bold tracking-[0.16em] text-[var(--kitchnlive-green)] uppercase">
            Opening inspector
          </p>
          <h2 className="mt-1 font-[family-name:var(--kitchnlive-font-display)] text-xl font-semibold text-[var(--kitchnlive-ink)]">
            {opening.openingType === "DOOR" ? "Door" : "Window"}
          </h2>
          <p className="mt-1 text-sm text-[var(--kitchnlive-deep-green)]">
            {Math.round(opening.width)} logical units · attached to wall {opening.wallId}
          </p>
        </div>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <div className="rounded-[var(--kitchnlive-radius-sm)] border border-[var(--kitchnlive-border)] bg-white/65 p-2">
            <dt className="text-xs font-bold tracking-wide text-[var(--kitchnlive-muted)] uppercase">Type</dt>
            <dd className="mt-1 font-semibold text-[var(--kitchnlive-ink)]">{opening.openingType === "DOOR" ? "Door" : "Window"}</dd>
          </div>
          <div className="rounded-[var(--kitchnlive-radius-sm)] border border-[var(--kitchnlive-border)] bg-white/65 p-2">
            <dt className="text-xs font-bold tracking-wide text-[var(--kitchnlive-muted)] uppercase">Width</dt>
            <dd className="mt-1 font-mono text-[var(--kitchnlive-ink)]">{Math.round(opening.width)} units</dd>
          </div>
          <div className="rounded-[var(--kitchnlive-radius-sm)] border border-[var(--kitchnlive-border)] bg-white/65 p-2">
            <dt className="text-xs font-bold tracking-wide text-[var(--kitchnlive-muted)] uppercase">Wall attachment</dt>
            <dd className="mt-1 truncate font-mono text-[var(--kitchnlive-ink)]" title={opening.wallId}>{opening.wallId}</dd>
          </div>
          <div className="rounded-[var(--kitchnlive-radius-sm)] border border-[var(--kitchnlive-border)] bg-white/65 p-2">
            <dt className="text-xs font-bold tracking-wide text-[var(--kitchnlive-muted)] uppercase">Swing</dt>
            <dd className="mt-1 font-mono text-[var(--kitchnlive-ink)]">{opening.swing}</dd>
          </div>
        </dl>
        {editing && (
          <div className="grid gap-3 border-t border-[var(--kitchnlive-border)] pt-4">
            <label className="grid gap-1 text-sm">
              Width (logical units)
              <Input
                type="number"
                min={1}
                value={opening.width}
                onChange={(event) => {
                  const width = Number(event.target.value);
                  if (Number.isFinite(width))
                    onOpeningChange((current) => ({ ...current, width }));
                }}
              />
            </label>
            {opening.openingType === "DOOR" && (
              <label className="grid gap-1 text-sm">
                Swing direction
                <select
                  value={opening.swing}
                  onChange={(event) =>
                    onOpeningChange((current) => ({
                      ...current,
                      swing: event.target.value as OpeningObject["swing"],
                    }))
                  }
                  className="h-10 rounded-[var(--kitchnlive-radius-sm)] border border-[var(--kitchnlive-border)] bg-white px-3 text-sm"
                >
                  <option value="LEFT">Left hinged</option>
                  <option value="RIGHT">Right hinged</option>
                  <option value="SLIDING">Sliding</option>
                </select>
              </label>
            )}
            <Button
              variant="outline"
              onClick={onOpeningDelete}
              className="border-destructive/40 text-destructive hover:bg-destructive/10"
            >
              <Trash2 />
              Delete {opening.openingType.toLowerCase()}
            </Button>
          </div>
        )}
      </Card>
    );
  if (!wall)
    return (
      <Card className="border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-cream)] p-5">
        <p className="text-xs font-bold tracking-[0.16em] text-[var(--kitchnlive-green)] uppercase">
          Inspector
        </p>
        <h2 className="mt-2 font-[family-name:var(--kitchnlive-font-display)] text-xl font-semibold text-[var(--kitchnlive-ink)]">
          Select a wall
        </h2>
        <p className="mt-2 text-sm leading-6 text-[var(--kitchnlive-deep-green)]">
          In edit mode, choose a wall to adjust its endpoints, logical length,
          or thickness.
        </p>
      </Card>
    );
  const changeNumber = (value: string, apply: (number: number) => void) => {
    const next = Number(value);
    if (Number.isFinite(next)) apply(next);
  };
  return (
    <Card className="gap-4 border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-cream)] p-5">
      <div>
        <p className="text-xs font-bold tracking-[0.16em] text-[var(--kitchnlive-green)] uppercase">
          Wall inspector
        </p>
        <h2 className="mt-1 font-[family-name:var(--kitchnlive-font-display)] text-xl font-semibold text-[var(--kitchnlive-ink)]">
          {Math.round(wallLength(wall))} logical units
        </h2>
      </div>
      <dl className="grid grid-cols-2 gap-2 text-sm text-[var(--kitchnlive-muted)]">
        <div>
          <dt>Start</dt>
          <dd className="font-mono text-[var(--kitchnlive-ink)]">
            {Math.round(wall.start.x)}, {Math.round(wall.start.y)}
          </dd>
        </div>
        <div>
          <dt>End</dt>
          <dd className="font-mono text-[var(--kitchnlive-ink)]">
            {Math.round(wall.end.x)}, {Math.round(wall.end.y)}
          </dd>
        </div>
      </dl>
      {editing && (
        <div className="grid gap-3 border-t border-[var(--kitchnlive-border)] pt-4">
          <label className="grid gap-1 text-sm">
            Length (logical units)
            <Input
              type="number"
              min={1}
              value={Math.round(wallLength(wall))}
              onChange={(event) =>
                changeNumber(event.target.value, (length) =>
                  onChange((current) => resizeWall(current, length)),
                )
              }
            />
          </label>
          <label className="grid gap-1 text-sm">
            Thickness (logical units)
            <Input
              type="number"
              min={1}
              value={wall.thickness}
              onChange={(event) =>
                changeNumber(event.target.value, (thickness) =>
                  onChange((current) => ({
                    ...current,
                    thickness: Math.max(1, thickness),
                  })),
                )
              }
            />
          </label>
          <Button
            variant="outline"
            onClick={onDelete}
            className="border-destructive/40 text-destructive hover:bg-destructive/10"
          >
            <Trash2 />
            Delete wall
          </Button>
        </div>
      )}
    </Card>
  );
}
