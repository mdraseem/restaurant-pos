"use client";

import { Billboard, Line, OrbitControls, PerspectiveCamera, Text } from "@react-three/drei";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { DoubleSide, Plane, Shape, Vector3, type GridHelper as ThreeGridHelper, type Group, type MeshStandardMaterial, type PerspectiveCamera as ThreePerspectiveCamera } from "three";
import type { FloorLayoutDocumentDto } from "@nodedr-restaurant/types";
import { getSceneCameraFrame, getSceneCameraFrameKey, getSceneChairPositions, getSceneCounterRenderStyle, getSceneFixtures, getSceneFloorFrame, getSceneTableFilterPresentation, getSceneTableLabelMetrics, getSceneTablePresentation, getSceneWallOpacity, getSceneZoneLabelMetrics, SCENE_CAMERA_FOV_DEGREES, SCENE_DEPTH, SCENE_FIXTURE_RENDER_STYLE, SCENE_FLOOR_RENDER_STYLE, SCENE_FURNITURE_STYLE, SCENE_LIGHTING, SCENE_WALL_RENDER_STYLE, SCENE_WIDTH, SCENE_ZONE_RENDER_STYLE, toSceneArchitecture, toSceneCounters, toSceneZones, worldToLayoutPosition, type LayoutBounds, type SceneArchitectureWall, type SceneCameraFrame, type SceneCounter, type SceneFixture, type SceneTable, type SceneTableStatusFilter, type SceneZone } from "./scene-layout";
import { TableLayout2d } from "./table-layout-2d";

const FLOOR_PLANE = new Plane(new Vector3(0, 1, 0), 0);
const ZONE_OVERLAY_HEIGHT = 0.026;
const ZONE_BOUNDARY_HEIGHT = 0.042;
const ZONE_LABEL_HEIGHT = 0.054;
const ignoreRaycast = () => undefined;
type PointerCaptureTarget = { setPointerCapture(pointerId: number): void; releasePointerCapture(pointerId: number): void };

function ResizeInvalidator() {
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => { invalidate(); }, [invalidate]);
  return null;
}

/**
 * Applies a calculated initial pose only when the authored footprint or viewport
 * changes. Selection/status renders intentionally keep the operator's orbit.
 */
function SceneCameraController({ frame, frameKey, dragging, editing }: { frame: SceneCameraFrame; frameKey: string; dragging: boolean; editing: boolean }) {
  const camera = useRef<ThreePerspectiveCamera>(null);
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const appliedFrameKey = useRef<string | undefined>(undefined);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    if (appliedFrameKey.current === frameKey || !camera.current) return;
    camera.current.position.set(...frame.position);
    controls.current?.target.set(...frame.target);
    controls.current?.update();
    appliedFrameKey.current = frameKey;
    invalidate();
  }, [frame, frameKey, invalidate]);
  return <>
    <PerspectiveCamera ref={camera} makeDefault fov={SCENE_CAMERA_FOV_DEGREES} />
    <OrbitControls ref={controls} enableDamping={false} enabled={!dragging} enablePan={!editing} minDistance={frame.minDistance} maxDistance={frame.maxDistance} minPolarAngle={0.62} maxPolarAngle={1.32} />
  </>;
}

function SubtleFloorGrid({ floor }: { floor: { centerX: number; centerZ: number; width: number; depth: number } }) {
  const grid = useRef<ThreeGridHelper>(null);
  useEffect(() => {
    const materials = grid.current ? (Array.isArray(grid.current.material) ? grid.current.material : [grid.current.material]) : [];
    materials.forEach((material) => {
      material.transparent = true;
      material.opacity = SCENE_FLOOR_RENDER_STYLE.gridOpacity;
      material.depthWrite = false;
      material.needsUpdate = true;
    });
  }, [floor]);
  return <gridHelper ref={grid} args={[1, 16, SCENE_FLOOR_RENDER_STYLE.gridPrimary, SCENE_FLOOR_RENDER_STYLE.gridSecondary]} position={[floor.centerX, 0.014, floor.centerZ]} scale={[floor.width * 0.965, 1, floor.depth * 0.965]} raycast={ignoreRaycast} />;
}

function TableBase({ shape, width, depth }: { shape: SceneTable["shape"]; width: number; depth: number }) {
  if (shape === "round") return <group>
    <mesh position={[0, -0.22, 0]} raycast={ignoreRaycast}><cylinderGeometry args={[Math.max(0.06, width * 0.1), Math.max(0.05, width * 0.075), 0.34, 16]} /><meshStandardMaterial color={SCENE_FURNITURE_STYLE.tableBase} roughness={0.46} metalness={0.14} /></mesh>
    <mesh position={[0, -0.38, 0]} raycast={ignoreRaycast}><cylinderGeometry args={[Math.max(0.16, width * 0.28), Math.max(0.14, width * 0.23), 0.055, 16]} /><meshStandardMaterial color={SCENE_FURNITURE_STYLE.tableBase} roughness={0.52} metalness={0.12} /></mesh>
  </group>;
  const offsets = [[-width / 2.8, -depth / 2.8], [width / 2.8, -depth / 2.8], [-width / 2.8, depth / 2.8], [width / 2.8, depth / 2.8]] as const;
  return <>{offsets.map(([x, z]) => <mesh key={`${x}:${z}`} position={[x, -0.22, z]} raycast={ignoreRaycast}><boxGeometry args={[0.075, 0.42, 0.075]} /><meshStandardMaterial color={SCENE_FURNITURE_STYLE.tableBase} roughness={0.5} metalness={0.12} /></mesh>)}<mesh position={[0, -0.35, 0]} raycast={ignoreRaycast}><boxGeometry args={[width * 0.66, 0.06, depth * 0.66]} /><meshStandardMaterial color={SCENE_FURNITURE_STYLE.tableBase} roughness={0.56} metalness={0.08} /></mesh></>;
}

function DiningChairs({ width, depth, capacity }: { width: number; depth: number; capacity: number }) {
  const chairs = useMemo(() => getSceneChairPositions(width, depth, capacity), [capacity, depth, width]);
  return <>{chairs.map((chair, index) => <group key={`${chair.x}:${chair.z}`} position={[chair.x, 0.13, chair.z]} rotation={[0, chair.rotation, 0]}>
    <mesh raycast={ignoreRaycast}><boxGeometry args={[0.24, 0.075, 0.24]} /><meshStandardMaterial color={SCENE_FURNITURE_STYLE.chairSeat} roughness={0.62} metalness={0.03} /></mesh>
    <mesh position={[0, 0.145, 0.086]} raycast={ignoreRaycast}><boxGeometry args={[0.24, 0.22, 0.035]} /><meshStandardMaterial color={SCENE_FURNITURE_STYLE.chairBack} roughness={0.56} metalness={0.05} /></mesh>
    {[[-0.085, -0.085], [0.085, -0.085], [-0.085, 0.085], [0.085, 0.085]].map(([x, z]) => <mesh key={`${index}:${x}:${z}`} position={[x, -0.13, z]} raycast={ignoreRaycast}><boxGeometry args={[0.032, 0.25, 0.032]} /><meshStandardMaterial color={SCENE_FURNITURE_STYLE.chairFrame} roughness={0.52} metalness={0.1} /></mesh>)}
  </group>)}</>;
}

function RoomBoundary() {
  const boundaries = [[0, 0.22, -SCENE_DEPTH / 2, SCENE_WIDTH, 0.44, 0.12], [0, 0.22, SCENE_DEPTH / 2, SCENE_WIDTH, 0.44, 0.12], [-SCENE_WIDTH / 2, 0.22, 0, 0.12, 0.44, SCENE_DEPTH], [SCENE_WIDTH / 2, 0.22, 0, 0.12, 0.44, SCENE_DEPTH]] as const;
  return <group>{boundaries.map(([x, y, z, width, height, depth], index) => <group key={index} position={[x, y, z]}><mesh><boxGeometry args={[width, height, depth]} /><meshStandardMaterial color={SCENE_WALL_RENDER_STYLE.surface} roughness={0.68} metalness={0.05} /></mesh><mesh position={[0, height / 2 - 0.014, 0]} raycast={ignoreRaycast}><boxGeometry args={[width, 0.028, depth]} /><meshStandardMaterial color={SCENE_WALL_RENDER_STYLE.cap} roughness={0.42} metalness={0.07} /></mesh></group>)}</group>;
}

function ArchitecturalWall({ wall, target }: { wall: SceneArchitectureWall; target: readonly [number, number, number] }) {
  const materials = useRef<Array<MeshStandardMaterial | null>>([]);
  const lastOpacity = useRef<number | undefined>(undefined);
  const camera = useThree((state) => state.camera);
  const opacity = getSceneWallOpacity(wall, camera.position, { x: target[0], z: target[2] });
  useFrame(() => {
    const nextOpacity = getSceneWallOpacity(wall, camera.position, { x: target[0], z: target[2] });
    if (lastOpacity.current !== undefined && Math.abs(lastOpacity.current - nextOpacity) < 0.005) return;
    materials.current.forEach((material) => { if (material) material.opacity = nextOpacity; });
    lastOpacity.current = nextOpacity;
  });
  return <group position={[wall.sceneStartX, 0, wall.sceneStartZ]} rotation={[0, wall.rotation, 0]}>
    {wall.segments.map((segment, index) => {
      const materialIndex = index * 3;
      return <group key={`${wall.id}:${segment.start}`} position={[segment.start + segment.length / 2, wall.height / 2, 0]}>
        <mesh castShadow receiveShadow><boxGeometry args={[segment.length, wall.height, wall.thickness]} /><meshStandardMaterial ref={(material) => { materials.current[materialIndex] = material; }} color={SCENE_WALL_RENDER_STYLE.surface} roughness={0.68} metalness={0.05} transparent opacity={opacity} depthWrite={false} /></mesh>
        <mesh position={[0, wall.height / 2 - 0.016, 0]} raycast={ignoreRaycast}><boxGeometry args={[segment.length, 0.032, wall.thickness]} /><meshStandardMaterial ref={(material) => { materials.current[materialIndex + 1] = material; }} color={SCENE_WALL_RENDER_STYLE.cap} roughness={0.4} metalness={0.08} transparent opacity={opacity} depthWrite={false} /></mesh>
        <mesh position={[0, 0, wall.thickness / 2 + 0.002]} raycast={ignoreRaycast}><boxGeometry args={[segment.length, wall.height * 0.94, 0.018]} /><meshStandardMaterial ref={(material) => { materials.current[materialIndex + 2] = material; }} color={SCENE_WALL_RENDER_STYLE.edge} roughness={0.5} metalness={0.04} transparent opacity={opacity} depthWrite={false} /></mesh>
      </group>;
    })}
    {wall.openings.map((opening) => {
      const isDoor = opening.openingType === "DOOR";
      const hingeAtStart = opening.swing !== "RIGHT";
      const hinge = hingeAtStart ? opening.sceneOffset : opening.sceneOffset + opening.sceneWidth;
      const leafCenter = hingeAtStart ? opening.sceneWidth / 2 : -opening.sceneWidth / 2;
      return <group key={opening.id} position={[hinge, 0, 0]}>
        {isDoor ? (
          <group rotation={[0, opening.swing === "SLIDING" ? 0 : hingeAtStart ? -Math.PI / 3 : Math.PI / 3, 0]}>
            <mesh position={[leafCenter, wall.height * 0.42, 0]} castShadow>
              <boxGeometry args={[opening.sceneWidth, wall.height * 0.84, Math.max(0.035, wall.thickness * 0.3)]} />
              <meshStandardMaterial color={SCENE_WALL_RENDER_STYLE.door} emissive="#11795f" emissiveIntensity={0.08} roughness={0.62} metalness={0.04} />
            </mesh>
          </group>
        ) : (
          <group position={[opening.sceneWidth / 2 - (hingeAtStart ? 0 : opening.sceneWidth), wall.height * 0.58, 0]}>
            <mesh><boxGeometry args={[opening.sceneWidth, 0.07, Math.max(0.025, wall.thickness * 0.34)]} /><meshStandardMaterial color={SCENE_WALL_RENDER_STYLE.windowLight} emissive="#11795f" emissiveIntensity={0.18} roughness={0.28} metalness={0.18} /></mesh>
            <mesh position={[0, 0, 0]}><boxGeometry args={[0.06, wall.height * 0.56, Math.max(0.025, wall.thickness * 0.36)]} /><meshStandardMaterial color={SCENE_WALL_RENDER_STYLE.windowFrame} roughness={0.48} /></mesh>
          </group>
        )}
      </group>;
    })}
  </group>;
}

function ArchitecturalCounter({ counter }: { counter: SceneCounter }) {
  const kitchen = counter.fixtureType === "KITCHEN_COUNTER";
  const style = getSceneCounterRenderStyle(counter.fixtureType);
  const label = counter.label ?? (kitchen ? "Kitchen counter" : "Service counter");
  const labelSize = Math.min(0.19, Math.max(0.115, Math.min(counter.width, counter.depth) * 0.24));
  return <group position={[counter.sceneX, counter.height / 2, counter.sceneZ]} rotation={[0, counter.rotation, 0]}>
    <mesh position={[0, -counter.height / 2 + 0.035, 0]} castShadow receiveShadow raycast={ignoreRaycast}><boxGeometry args={[counter.width * 0.96, 0.07, counter.depth * 0.96]} /><meshStandardMaterial color="#102521" roughness={0.64} metalness={0.05} /></mesh>
    <mesh castShadow receiveShadow raycast={ignoreRaycast}><boxGeometry args={[counter.width, counter.height * 0.9, counter.depth]} /><meshStandardMaterial color={style.cabinet} emissive={style.cabinet} emissiveIntensity={kitchen ? 0.025 : 0.055} roughness={0.48} metalness={0.1} /></mesh>
    <mesh position={[0, counter.height / 2 - 0.024, 0]} raycast={ignoreRaycast}><boxGeometry args={[counter.width, 0.048, counter.depth]} /><meshStandardMaterial color={style.worktop} roughness={0.36} metalness={0.08} /></mesh>
    <mesh position={[0, counter.height / 2 - 0.053, counter.depth / 2 - 0.012]} raycast={ignoreRaycast}><boxGeometry args={[counter.width * 0.9, 0.025, 0.024]} /><meshStandardMaterial color={style.edge} roughness={0.44} metalness={0.08} /></mesh>
    <mesh position={[0, -counter.height * 0.035, counter.depth / 2 + 0.002]} raycast={ignoreRaycast}><planeGeometry args={[counter.width * 0.84, counter.height * 0.5]} /><meshStandardMaterial color={style.fascia} roughness={0.55} metalness={0.04} side={DoubleSide} /></mesh>
    <mesh position={[0, counter.height * 0.2, counter.depth / 2 + 0.004]} raycast={ignoreRaycast}><planeGeometry args={[counter.width * 0.7, 0.025]} /><meshBasicMaterial color={style.edge} side={DoubleSide} /></mesh>
    <Billboard position={[0, counter.height / 2 + 0.075, 0]} follow>
      <mesh position={[0, 0, -0.002]} raycast={ignoreRaycast}><planeGeometry args={[Math.max(0.34, Math.min(counter.width * 0.86, label.length * labelSize * 0.58 + 0.12)), labelSize + 0.1]} /><meshBasicMaterial color="#102521" transparent opacity={0.82} depthWrite={false} /></mesh>
      <Text position={[0, 0, 0.004]} fontSize={labelSize} color={style.label} outlineWidth={0.007} outlineColor={style.labelOutline} anchorX="center" anchorY="middle" maxWidth={Math.max(0.32, counter.width * 0.76)} raycast={ignoreRaycast}>{label}</Text>
    </Billboard>
  </group>;
}

function ProceduralFixture({ fixture }: { fixture: SceneFixture }) {
  const worktopHeight = fixture.height / 2 - 0.028;
  const legOffsets = [[-fixture.width * 0.38, -fixture.depth * 0.32], [fixture.width * 0.38, -fixture.depth * 0.32], [-fixture.width * 0.38, fixture.depth * 0.32], [fixture.width * 0.38, fixture.depth * 0.32]] as const;
  if (fixture.kind === "SERVICE_TERMINAL") return <group position={[fixture.sceneX, fixture.elevation + fixture.height / 2, fixture.sceneZ]} rotation={[0, fixture.rotation, 0]} raycast={ignoreRaycast}>
    <mesh raycast={ignoreRaycast}><boxGeometry args={[fixture.width, fixture.height * 0.7, fixture.depth]} /><meshStandardMaterial color={SCENE_FIXTURE_RENDER_STYLE.terminal} roughness={0.34} metalness={0.16} /></mesh>
    <mesh position={[0, fixture.height * 0.38, -fixture.depth * 0.18]} rotation={[-0.24, 0, 0]} raycast={ignoreRaycast}><boxGeometry args={[fixture.width * 0.78, fixture.height * 0.28, 0.014]} /><meshStandardMaterial color={SCENE_FIXTURE_RENDER_STYLE.cookingAccent} emissive={SCENE_FIXTURE_RENDER_STYLE.cookingAccent} emissiveIntensity={0.1} roughness={0.24} metalness={0.06} /></mesh>
  </group>;
  const cooking = fixture.kind === "COOKING_STATION";
  const shelf = fixture.kind === "SERVICE_SHELF";
  const storage = fixture.kind === "LOW_STORAGE";
  const body = cooking ? SCENE_FIXTURE_RENDER_STYLE.cooking : shelf ? SCENE_FIXTURE_RENDER_STYLE.service : storage ? SCENE_FURNITURE_STYLE.tableBase : SCENE_FIXTURE_RENDER_STYLE.bench;
  return <group position={[fixture.sceneX, fixture.elevation + fixture.height / 2, fixture.sceneZ]} rotation={[0, fixture.rotation, 0]}>
    <mesh raycast={ignoreRaycast}><boxGeometry args={[fixture.width, fixture.height * (shelf || storage ? 0.9 : 0.16), fixture.depth]} /><meshStandardMaterial color={body} roughness={cooking ? 0.36 : shelf ? 0.44 : 0.52} metalness={cooking ? 0.12 : 0.06} /></mesh>
    {!storage && legOffsets.map(([x, z]) => <mesh key={`${x}:${z}`} position={[x, -fixture.height * 0.36, z]} raycast={ignoreRaycast}><boxGeometry args={[0.045, fixture.height * 0.62, 0.045]} /><meshStandardMaterial color={SCENE_FIXTURE_RENDER_STYLE.frame} roughness={0.48} metalness={0.12} /></mesh>)}
    <mesh position={[0, worktopHeight, 0]} raycast={ignoreRaycast}><boxGeometry args={[fixture.width * 1.02, 0.056, fixture.depth * 1.02]} /><meshStandardMaterial color={cooking ? SCENE_FIXTURE_RENDER_STYLE.cookingAccent : SCENE_FIXTURE_RENDER_STYLE.worktop} roughness={cooking ? 0.28 : 0.32} metalness={0.1} /></mesh>
    {cooking && [[-0.2, -0.15], [0.2, -0.15], [-0.2, 0.15], [0.2, 0.15]].map(([x, z]) => <mesh key={`${x}:${z}`} position={[x * fixture.width, worktopHeight + 0.032, z * fixture.depth]} rotation={[-Math.PI / 2, 0, 0]} raycast={ignoreRaycast}><torusGeometry args={[Math.min(fixture.width, fixture.depth) * 0.11, 0.012, 6, 12]} /><meshBasicMaterial color={SCENE_FIXTURE_RENDER_STYLE.frame} /></mesh>)}
    {shelf && <mesh position={[0, fixture.height * 0.03, fixture.depth / 2 + 0.004]} raycast={ignoreRaycast}><planeGeometry args={[fixture.width * 0.7, 0.022]} /><meshBasicMaterial color={SCENE_FIXTURE_RENDER_STYLE.cookingAccent} /></mesh>}
  </group>;
}

function ArchitecturalZone({ zone }: { zone: SceneZone }) {
  const shape = useMemo(() => {
    const [first, ...rest] = zone.vertices;
    const next = new Shape();
    next.moveTo(first.x, -first.z);
    rest.forEach((vertex) => next.lineTo(vertex.x, -vertex.z));
    next.closePath();
    return next;
  }, [zone.vertices]);
  const style = SCENE_ZONE_RENDER_STYLE[zone.zoneType];
  const labelMetrics = getSceneZoneLabelMetrics(zone.vertices);
  const label = `${zone.zoneType} · ${zone.label}`;
  return <group>
    <mesh position={[0, ZONE_OVERLAY_HEIGHT, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={-2} raycast={ignoreRaycast}>
      <shapeGeometry args={[shape]} />
      <meshBasicMaterial color={style.fill} transparent opacity={style.fillOpacity} depthWrite={false} side={DoubleSide} />
    </mesh>
    <Line points={[...zone.vertices, zone.vertices[0]].map((vertex) => [vertex.x, ZONE_BOUNDARY_HEIGHT, vertex.z])} color={style.boundary} lineWidth={1.35} transparent opacity={style.boundaryOpacity} raycast={ignoreRaycast} />
    <Billboard position={[zone.centerX, ZONE_LABEL_HEIGHT + 0.065, zone.centerZ]} follow>
      <Text fontSize={labelMetrics.fontSize} color={style.label} outlineWidth={0.014} outlineColor={style.labelOutline} anchorX="center" anchorY="middle" maxWidth={labelMetrics.maxWidth} renderOrder={-1} raycast={ignoreRaycast}>{label}</Text>
    </Billboard>
  </group>;
}

function TableStatusIndicator({ table, selected, hovered }: { table: SceneTable; selected: boolean; hovered: boolean }) {
  const presentation = getSceneTablePresentation(table);
  const offset = Math.min(table.sceneWidth, table.sceneDepth) * 0.24;
  return <group position={[0, 0.16, -offset]} raycast={ignoreRaycast}>
    <mesh raycast={ignoreRaycast}><cylinderGeometry args={[0.082, 0.082, 0.028, 16]} /><meshStandardMaterial color="#102521" roughness={0.52} /></mesh>
    <mesh position={[0, 0.018, 0]} raycast={ignoreRaycast}><cylinderGeometry args={[0.057, 0.057, 0.01, 16]} /><meshStandardMaterial color={presentation.statusColor} emissive={presentation.statusColor} emissiveIntensity={selected ? 0.65 : hovered ? 0.42 : 0.24} roughness={0.32} /></mesh>
  </group>;
}

function SceneTableMesh({ table, selected, hovered, statusFilter, editing, bounds, snapToGrid, onSelect, onMove, onDragChange, onHoverChange }: { table: SceneTable; selected: boolean; hovered: boolean; statusFilter: SceneTableStatusFilter; editing: boolean; bounds: LayoutBounds; snapToGrid: boolean; onSelect: (tableId: string) => void; onMove: (tableId: string, position: { posX: number; posY: number }) => void; onDragChange: (dragging: boolean) => void; onHoverChange: (tableId: string | null) => void }) {
  const group = useRef<Group>(null);
  const dragging = useRef(false);
  const presentation = getSceneTablePresentation(table);
  const filterPresentation = getSceneTableFilterPresentation(table.status, statusFilter, selected);
  const color = presentation.statusColor;
  const labelMetrics = getSceneTableLabelMetrics(table, presentation.label);
  const geometry = useMemo(() => table.shape === "round" ? <cylinderGeometry args={[table.sceneWidth / 2, table.sceneWidth / 2, 0.18, 24]} /> : <boxGeometry args={[table.sceneWidth, 0.18, table.sceneDepth]} />, [table.sceneDepth, table.sceneWidth, table.shape]);
  const moveFromRay = (event: ThreeEvent<PointerEvent>) => {
    const point = event.ray.intersectPlane(FLOOR_PLANE, new Vector3());
    if (point) onMove(table.id, worldToLayoutPosition(point, table, bounds, snapToGrid));
  };
  return <group ref={group} position={[table.sceneX, 0.34, table.sceneZ]} rotation={[0, (-table.rotation * Math.PI) / 180, 0]}>
    <DiningChairs width={table.sceneWidth} depth={table.sceneDepth} capacity={table.capacity} />
    <TableBase shape={table.shape} width={table.sceneWidth} depth={table.sceneDepth} />
    <mesh position={[0, -0.11, 0]} raycast={ignoreRaycast}>{table.shape === "round" ? <cylinderGeometry args={[table.sceneWidth * 0.52, table.sceneWidth * 0.52, 0.05, 24]} /> : <boxGeometry args={[table.sceneWidth * 1.035, 0.05, table.sceneDepth * 1.035]} />}<meshStandardMaterial color={SCENE_FURNITURE_STYLE.tabletopEdge} roughness={0.5} metalness={0.05} /></mesh>
    <mesh onClick={(event) => { event.stopPropagation(); onSelect(table.id); }} onPointerDown={(event) => { event.stopPropagation(); onSelect(table.id); if (!editing) return; (event.target as unknown as PointerCaptureTarget).setPointerCapture(event.pointerId); dragging.current = true; onDragChange(true); moveFromRay(event); }} onPointerMove={(event) => { if (!dragging.current) return; event.stopPropagation(); moveFromRay(event); }} onPointerUp={(event) => { if (!dragging.current) return; event.stopPropagation(); (event.target as unknown as PointerCaptureTarget).releasePointerCapture(event.pointerId); dragging.current = false; onDragChange(false); }} onPointerCancel={() => { dragging.current = false; onDragChange(false); }} onPointerOver={(event) => { event.stopPropagation(); onHoverChange(table.id); document.body.style.cursor = editing ? "grab" : "pointer"; }} onPointerOut={() => { if (!dragging.current) { onHoverChange(null); document.body.style.cursor = "auto"; } }}>
      {geometry}<meshStandardMaterial color={SCENE_FURNITURE_STYLE.tabletop} emissive={color} emissiveIntensity={selected ? 0.2 : hovered ? 0.11 : 0.035} roughness={0.42} metalness={0.08} transparent={filterPresentation.deEmphasized} opacity={filterPresentation.deEmphasized ? 0.48 : 1} />
    </mesh>
    {table.shape === "round" ? <mesh position={[0, 0.1, 0]} raycast={ignoreRaycast}><torusGeometry args={[table.sceneWidth * 0.34, Math.max(0.026, table.sceneWidth * 0.035), 8, 24]} /><meshBasicMaterial color={color} /></mesh> : <mesh position={[0, 0.1, table.sceneDepth * 0.29]} raycast={ignoreRaycast}><boxGeometry args={[table.sceneWidth * 0.76, 0.018, Math.max(0.045, table.sceneDepth * 0.09)]} /><meshBasicMaterial color={color} /></mesh>}
    {(selected || hovered) && <mesh position={[0, 0.13, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={ignoreRaycast}><ringGeometry args={[Math.max(table.sceneWidth, table.sceneDepth) * 0.64, Math.max(table.sceneWidth, table.sceneDepth) * 0.72, 24]} /><meshBasicMaterial color={selected ? SCENE_FURNITURE_STYLE.accent : color} transparent opacity={selected ? 0.92 : 0.5} /></mesh>}
    <TableStatusIndicator table={table} selected={selected} hovered={hovered} />
    <Billboard position={[0, labelMetrics.height, 0]} follow>
      <mesh position={[0, 0, -0.002]} renderOrder={1} raycast={ignoreRaycast}><planeGeometry args={[labelMetrics.backgroundWidth, labelMetrics.backgroundHeight]} /><meshBasicMaterial color="#102521" transparent opacity={0.88} depthWrite={false} /></mesh>
      <Text position={[0, 0, 0.004]} fontSize={labelMetrics.fontSize} color="#fbfaf5" outlineWidth={0.008} outlineColor="#183b35" anchorX="center" anchorY="middle" renderOrder={2} raycast={ignoreRaycast}>{presentation.label}</Text>
    </Billboard>
  </group>;
}

function SceneContents({ tables, architecture, counters, zones, selectedTableId, statusFilter, editing, bounds, snapToGrid, onSelect, onMove }: { tables: SceneTable[]; architecture: SceneArchitectureWall[]; counters: SceneCounter[]; zones: SceneZone[]; selectedTableId: string | null; statusFilter: SceneTableStatusFilter; editing: boolean; bounds: LayoutBounds; snapToGrid: boolean; onSelect: (tableId: string) => void; onMove: (tableId: string, position: { posX: number; posY: number }) => void }) {
  const [dragging, setDragging] = useState(false);
  const [hoveredTableId, setHoveredTableId] = useState<string | null>(null);
  const size = useThree((state) => state.size);
  const camera = useMemo(() => getSceneCameraFrame(tables, architecture, counters, zones, size.width / Math.max(1, size.height)), [architecture, counters, size.height, size.width, tables, zones]);
  const cameraFrameKey = useMemo(() => getSceneCameraFrameKey(camera), [camera]);
  const floor = useMemo(() => getSceneFloorFrame(tables, architecture, counters, zones), [architecture, counters, tables, zones]);
  const fixtures = useMemo(() => getSceneFixtures(tables, architecture, counters, zones), [architecture, counters, tables, zones]);
  return <>
    <color attach="background" args={["#0b1b18"]} />
    <ambientLight intensity={SCENE_LIGHTING.ambient.intensity} color={SCENE_LIGHTING.ambient.color} />
    <hemisphereLight args={[SCENE_LIGHTING.hemisphere.sky, SCENE_LIGHTING.hemisphere.ground, SCENE_LIGHTING.hemisphere.intensity]} />
    <directionalLight position={SCENE_LIGHTING.key.position} intensity={SCENE_LIGHTING.key.intensity} color={SCENE_LIGHTING.key.color} />
    <directionalLight position={SCENE_LIGHTING.fill.position} intensity={SCENE_LIGHTING.fill.intensity} color={SCENE_LIGHTING.fill.color} />
    <SceneCameraController frame={camera} frameKey={cameraFrameKey} dragging={dragging} editing={editing} />
    <mesh position={[floor.centerX, 0, floor.centerZ]} rotation={[-Math.PI / 2, 0, 0]} raycast={ignoreRaycast}><planeGeometry args={[floor.width, floor.depth]} /><meshStandardMaterial color={SCENE_FLOOR_RENDER_STYLE.surface} roughness={0.94} metalness={0.01} /></mesh>
    <mesh position={[floor.centerX, 0.006, floor.centerZ]} rotation={[-Math.PI / 2, 0, 0]} raycast={ignoreRaycast}><planeGeometry args={[floor.width * 0.965, floor.depth * 0.965]} /><meshStandardMaterial color={SCENE_FLOOR_RENDER_STYLE.inlay} roughness={0.9} metalness={0.02} /></mesh>
    <SubtleFloorGrid floor={floor} />
    {zones.map((zone) => <ArchitecturalZone key={zone.id} zone={zone} />)}
    {architecture.length ? architecture.map((wall) => <ArchitecturalWall key={wall.id} wall={wall} target={camera.target} />) : <RoomBoundary />}
    {counters.map((counter) => <ArchitecturalCounter key={counter.id} counter={counter} />)}
    {fixtures.map((fixture) => <ProceduralFixture key={fixture.id} fixture={fixture} />)}
    {tables.map((table) => <SceneTableMesh key={table.id} table={table} selected={selectedTableId === table.id} hovered={hoveredTableId === table.id} statusFilter={statusFilter} editing={editing} bounds={bounds} snapToGrid={snapToGrid} onSelect={onSelect} onMove={onMove} onDragChange={setDragging} onHoverChange={setHoveredTableId} />)}
    <ResizeInvalidator />
  </>;
}

export function RestaurantSceneCanvas({ tables, bounds, architectureDocument, selectedTableId, statusFilter = "ALL", editing, snapToGrid, onSelect, onMove, immersive = false }: { tables: SceneTable[]; bounds: LayoutBounds; architectureDocument?: FloorLayoutDocumentDto; selectedTableId: string | null; statusFilter?: SceneTableStatusFilter; editing: boolean; snapToGrid: boolean; onSelect: (tableId: string) => void; onMove: (tableId: string, position: { posX: number; posY: number }) => void; immersive?: boolean }) {
  const architecture = useMemo(() => toSceneArchitecture(architectureDocument, bounds), [architectureDocument, bounds]);
  const counters = useMemo(() => toSceneCounters(architectureDocument, bounds), [architectureDocument, bounds]);
  const zones = useMemo(() => toSceneZones(architectureDocument, bounds), [architectureDocument, bounds]);
  return <div className={immersive ? "h-[min(68vh,44rem)] min-h-[34rem] overflow-hidden rounded-2xl border border-slate-700 bg-slate-950" : "h-96 overflow-hidden rounded-2xl border border-slate-700 bg-slate-950"} aria-label="Interactive 3D restaurant floor plan">
    <Canvas frameloop="demand" dpr={[1, 1.5]} gl={{ antialias: true, powerPreference: "low-power" }} fallback={<TableLayout2d tables={tables} bounds={bounds} architectureDocument={architectureDocument} selectedTableId={selectedTableId} statusFilter={statusFilter} onSelect={onSelect} editing={editing} snapToGrid={snapToGrid} onMove={onMove} immersive={immersive} />} onPointerMissed={() => onSelect("")}>
      <SceneContents tables={tables} architecture={architecture} counters={counters} zones={zones} bounds={bounds} selectedTableId={selectedTableId} statusFilter={statusFilter} editing={editing} snapToGrid={snapToGrid} onSelect={onSelect} onMove={onMove} />
    </Canvas>
  </div>;
}
