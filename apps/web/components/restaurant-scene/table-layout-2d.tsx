"use client";

import { Maximize, Minus, Move, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { FloorLayoutDocumentDto } from "@nodedr-restaurant/types";
import { cn } from "@/lib/utils";
import {
  clampLayoutPosition,
  getFitTransform,
  layoutToViewport,
  SCENE_DEPTH,
  SCENE_WIDTH,
  SCENE_ZONE_STYLE,
  TABLE_STATUS_META,
  tableLabel,
  getSceneTableFilterPresentation,
  toSceneArchitecture,
  toSceneCounters,
  toSceneZones,
  type LayoutBounds,
  type SceneTable,
  type SceneTableStatusFilter,
  type ViewportSize,
  viewportToLayout,
} from "./scene-layout";

const DEFAULT_VIEWPORT: ViewportSize = { width: 640, height: 384 };
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.25;

export function TableLayout2d({
  tables, bounds, architectureDocument, selectedTableId, statusFilter = "ALL", onSelect, editing = false, snapToGrid = true, onMove, immersive = false,
}: {
  tables: SceneTable[];
  bounds: LayoutBounds;
  architectureDocument?: FloorLayoutDocumentDto;
  selectedTableId: string | null;
  statusFilter?: SceneTableStatusFilter;
  onSelect: (tableId: string) => void;
  editing?: boolean;
  snapToGrid?: boolean;
  onMove?: (tableId: string, position: { posX: number; posY: number }) => void;
  immersive?: boolean;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const draggingTableId = useRef<string | null>(null);
  const panning = useRef<{ pointerId: number; x: number; y: number; panX: number; panY: number } | null>(null);
  const [viewport, setViewport] = useState(DEFAULT_VIEWPORT);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const fit = useMemo(() => getFitTransform(tables, viewport, 28, architectureDocument), [tables, viewport, architectureDocument]);
  const architecture = useMemo(() => toSceneArchitecture(architectureDocument, bounds), [architectureDocument, bounds]);
  const counters = useMemo(() => toSceneCounters(architectureDocument, bounds), [architectureDocument, bounds]);
  const zones = useMemo(() => toSceneZones(architectureDocument, bounds), [architectureDocument, bounds]);
  const scale = fit.scale * zoom;

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const update = () => setViewport({ width: stage.clientWidth, height: stage.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  const fitToFloor = () => { setZoom(1); setPan({ x: 0, y: 0 }); };
  const moveFromPointer = (table: SceneTable, clientX: number, clientY: number) => {
    const stage = stageRef.current;
    if (!stage || !onMove) return;
    const rect = stage.getBoundingClientRect();
    const point = viewportToLayout({ x: clientX - rect.left, y: clientY - rect.top }, viewport, fit, zoom, pan);
    onMove(table.id, clampLayoutPosition(table, { posX: point.x - table.width / 2, posY: point.y - table.height / 2 }, bounds, snapToGrid));
  };

  return (
    <div className="rounded-2xl border border-[#31534a] bg-[#102521]/75">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#31534a] px-4 py-3">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--kitchnlive-lime)]/80">{editing ? "2D layout editor" : "2D floor plan"}</p>
        <div className="flex items-center gap-1" aria-label="Floor plan viewport controls">
          <Button variant="ghost" size="icon-sm" onClick={() => setZoom((value) => Math.max(MIN_ZOOM, value - ZOOM_STEP))} aria-label="Zoom out" className="text-[#d7e2dc] hover:bg-[#31534a] hover:text-[var(--kitchnlive-cream)]"><Minus /></Button>
          <span className="min-w-12 text-center text-xs tabular-nums text-[#d7e2dc]">{Math.round(zoom * 100)}%</span>
          <Button variant="ghost" size="icon-sm" onClick={() => setZoom((value) => Math.min(MAX_ZOOM, value + ZOOM_STEP))} aria-label="Zoom in" className="text-[#d7e2dc] hover:bg-[#31534a] hover:text-[var(--kitchnlive-cream)]"><Plus /></Button>
          <Button variant="ghost" size="sm" onClick={fitToFloor} className="text-[#d7e2dc] hover:bg-[#31534a] hover:text-[var(--kitchnlive-cream)]"><Maximize />Fit to floor</Button>
        </div>
      </div>
      <div
        ref={stageRef}
        className={cn("relative touch-none overflow-hidden bg-[linear-gradient(135deg,#183b35,#102521)]", immersive ? "h-[min(68vh,44rem)] min-h-[34rem]" : "h-96", isPanning && "cursor-grabbing", !editing && !isPanning && "cursor-grab")}
        onPointerDown={(event) => {
          if (event.target !== event.currentTarget) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          panning.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y };
          setIsPanning(true);
        }}
        onPointerMove={(event) => {
          const dragTable = tables.find((table) => table.id === draggingTableId.current);
          if (dragTable) { moveFromPointer(dragTable, event.clientX, event.clientY); return; }
          if (panning.current?.pointerId === event.pointerId) setPan({ x: panning.current.panX + event.clientX - panning.current.x, y: panning.current.panY + event.clientY - panning.current.y });
        }}
        onPointerUp={(event) => {
          if (panning.current?.pointerId === event.pointerId) { event.currentTarget.releasePointerCapture(event.pointerId); panning.current = null; setIsPanning(false); }
          draggingTableId.current = null;
        }}
        onPointerCancel={() => { panning.current = null; draggingTableId.current = null; setIsPanning(false); }}
      >
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(color-mix(in_srgb,var(--kitchnlive-lime),transparent_91%)_1px,transparent_1px),linear-gradient(90deg,color-mix(in_srgb,var(--kitchnlive-lime),transparent_91%)_1px,transparent_1px)] bg-[size:28px_28px]" />
        <svg className="pointer-events-none absolute inset-0 size-full" aria-hidden="true">
          {zones.map((zone) => {
            const vertices = zone.vertices.map((vertex) => layoutToViewport({ x: (vertex.x / SCENE_WIDTH + 0.5) * bounds.width + bounds.minX, y: (vertex.z / SCENE_DEPTH + 0.5) * bounds.height + bounds.minY }, viewport, fit, zoom, pan));
            const center = layoutToViewport({ x: (zone.centerX / SCENE_WIDTH + 0.5) * bounds.width + bounds.minX, y: (zone.centerZ / SCENE_DEPTH + 0.5) * bounds.height + bounds.minY }, viewport, fit, zoom, pan);
            const style = SCENE_ZONE_STYLE[zone.zoneType];
            return <g key={zone.id} pointerEvents="none">
              <polygon points={vertices.map((vertex) => `${vertex.x},${vertex.y}`).join(" ")} fill={style.fill} fillOpacity={0.15} stroke={style.boundary} strokeOpacity={0.8} strokeWidth={1.5} strokeDasharray="7 5" vectorEffect="non-scaling-stroke" />
              <text x={center.x} y={center.y} fill={style.label} fontSize="11" fontWeight="700" textAnchor="middle" dominantBaseline="middle" stroke="#102521" strokeWidth="2.5" paintOrder="stroke" className="select-none">{zone.zoneType} · {zone.label}</text>
            </g>;
          })}
        </svg>
        {architecture.map((sceneWall) => {
          const wall = architectureDocument?.objects.find((object) => object.kind === "WALL" && object.id === sceneWall.id);
          if (!wall || wall.kind !== "WALL") return null;
          const pointAt = (offset: number) => ({ x: wall.start.x + ((wall.end.x - wall.start.x) * offset) / sceneWall.logicalLength, y: wall.start.y + ((wall.end.y - wall.start.y) * offset) / sceneWall.logicalLength });
          return <div key={sceneWall.id} className="pointer-events-none">
            {sceneWall.segments.map((segment) => {
              const start = layoutToViewport(pointAt((segment.start / sceneWall.sceneLength) * sceneWall.logicalLength), viewport, fit, zoom, pan);
              const end = layoutToViewport(pointAt(((segment.start + segment.length) / sceneWall.sceneLength) * sceneWall.logicalLength), viewport, fit, zoom, pan);
              const length = Math.hypot(end.x - start.x, end.y - start.y);
              const angle = (Math.atan2(end.y - start.y, end.x - start.x) * 180) / Math.PI;
              return <span key={`${segment.start}:${segment.length}`} className="absolute origin-left rounded-full bg-[var(--kitchnlive-cream)] shadow-[0_0_0_1px_rgb(16_37_33_/_85%)]" style={{ left: start.x, top: start.y, width: length, height: Math.max(5, sceneWall.thickness * scale), transform: `translateY(-50%) rotate(${angle}deg)` }} />;
            })}
            {sceneWall.openings.map((opening) => {
              const start = layoutToViewport(pointAt(opening.offset), viewport, fit, zoom, pan);
              const end = layoutToViewport(pointAt(opening.offset + opening.width), viewport, fit, zoom, pan);
              const length = Math.max(10, Math.hypot(end.x - start.x, end.y - start.y));
              const angle = (Math.atan2(end.y - start.y, end.x - start.x) * 180) / Math.PI;
              const isDoor = opening.openingType === "DOOR";
              return <span key={opening.id} className="absolute origin-left" style={{ left: start.x, top: start.y, width: length, height: Math.max(14, sceneWall.thickness * scale + 10), transform: `translateY(-50%) rotate(${angle}deg)` }}>
                {isDoor ? <><span className="absolute bottom-1/2 left-0 h-0.5 w-full origin-left rotate-[42deg] rounded-full bg-[var(--kitchnlive-lime)]" /><span className="absolute bottom-1/2 left-0 size-[min(3.5rem,100%)] rounded-tl-full border-2 border-[var(--kitchnlive-lime)] border-r-0 border-b-0" /></> : <span className="absolute inset-y-0.5 inset-x-1 rounded-sm border-2 border-[var(--kitchnlive-cream)] bg-[var(--kitchnlive-green)]"><span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-[var(--kitchnlive-lime)]" /></span>}
              </span>;
            })}
          </div>;
        })}
        {counters.map((counter) => {
          const center = layoutToViewport({ x: (counter.sceneX / 12 + 0.5) * bounds.width + bounds.minX, y: (counter.sceneZ / 8 + 0.5) * bounds.height + bounds.minY }, viewport, fit, zoom, pan);
          return <div key={counter.id} className={cn("pointer-events-none absolute z-20 flex items-center justify-center border-2 px-1 text-center text-[10px] font-bold text-[var(--kitchnlive-cream)] shadow", counter.fixtureType === "KITCHEN_COUNTER" ? "border-[var(--kitchnlive-lime)] bg-[var(--kitchnlive-deep-green)]" : "border-[var(--kitchnlive-cream)] bg-[var(--kitchnlive-green)]")} style={{ left: center.x, top: center.y, width: Math.max(28, counter.width / 12 * bounds.width * fit.scale * zoom), height: Math.max(22, counter.depth / 8 * bounds.height * fit.scale * zoom), transform: `translate(-50%,-50%) rotate(${-counter.rotation * 180 / Math.PI}deg)` }}>{counter.label ?? "Counter"}</div>;
        })}
        {tables.length === 0 ? (
          <div className="relative flex h-full items-center justify-center p-6 text-center text-sm text-slate-300">No tables have been configured on this floor yet.</div>
        ) : tables.map((table) => {
          const meta = TABLE_STATUS_META[table.status];
          const isSelected = selectedTableId === table.id;
          const filterPresentation = getSceneTableFilterPresentation(table.status, statusFilter, isSelected);
          const centre = layoutToViewport({ x: table.posX + table.width / 2, y: table.posY + table.height / 2 }, viewport, fit, zoom, pan);
          const centerX = centre.x;
          const centerY = centre.y;
          const compactLabel = table.name && table.name.length <= 9 ? table.name : `#${table.number}`;
          return <button
            key={table.id}
            type="button"
            onClick={() => onSelect(table.id)}
            onPointerDown={(event) => {
              event.stopPropagation();
              onSelect(table.id);
              if (!editing) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              draggingTableId.current = table.id;
              moveFromPointer(table, event.clientX, event.clientY);
            }}
            onPointerMove={(event) => {
              if (draggingTableId.current !== table.id) return;
              event.stopPropagation();
              moveFromPointer(table, event.clientX, event.clientY);
            }}
            onPointerUp={(event) => {
              if (draggingTableId.current !== table.id) return;
              event.currentTarget.releasePointerCapture(event.pointerId);
              draggingTableId.current = null;
            }}
            aria-pressed={isSelected}
            className={cn("absolute flex items-center justify-center border px-1 text-center text-[11px] font-bold shadow-lg outline-none transition focus-visible:ring-2 focus-visible:ring-[var(--kitchnlive-lime)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--kitchnlive-ink)]", editing ? "cursor-grab active:cursor-grabbing" : "cursor-pointer", table.shape === "round" && "rounded-full", table.shape !== "round" && "rounded-lg", meta.className, filterPresentation.deEmphasized && "opacity-55 saturate-50", isSelected && "ring-2 ring-[var(--kitchnlive-lime)] ring-offset-2 ring-offset-[var(--kitchnlive-ink)]")}
            style={{ left: centerX, top: centerY, width: Math.max(28, table.width * scale), height: Math.max(24, table.height * scale), transform: `translate(-50%, -50%) rotate(${table.rotation}deg)` }}
          >
            <span className="sr-only">{meta.label}: </span><span className="whitespace-nowrap">{compactLabel}</span>
          </button>;
        })}
        <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-1.5 rounded-full border border-[#4c7067] bg-[#102521]/90 px-2.5 py-1 text-[11px] text-[#d7e2dc]"><Move className="h-3 w-3" />Drag empty space to pan</div>
      </div>
    </div>
  );
}
