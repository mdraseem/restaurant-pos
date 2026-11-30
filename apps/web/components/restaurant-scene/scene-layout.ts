import type { RestaurantTable } from "@/hooks/use-tables";
import type { FloorLayoutDocumentDto } from "@nodedr-restaurant/types";

export type LayoutBounds = { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
export type LayoutExtent = LayoutBounds & { centerX: number; centerY: number };
export type ViewportSize = { width: number; height: number };
export type FitTransform = { scale: number; centerX: number; centerY: number };
export type ViewportPan = { x: number; y: number };
type LayoutTable = Pick<RestaurantTable, "posX" | "posY" | "width" | "height" | "rotation">;

export type SceneTable = RestaurantTable & { sceneX: number; sceneZ: number; sceneWidth: number; sceneDepth: number };

export const SCENE_WIDTH = 12;
export const SCENE_DEPTH = 8;
/** Preview-only conversion for visual wall height; it is not a physical unit or calibration. */
export const ARCHITECTURE_PREVIEW_VERTICAL_SCALE = 1 / 180;
/** Preview-only counter height in normalized scene units; not a physical measurement. */
export const ARCHITECTURE_PREVIEW_COUNTER_HEIGHT = 0.72;
/** Target initial viewport occupancy for the saved floor-plan footprint. */
export const SCENE_CAMERA_CONTENT_COVERAGE = 0.8;
/** Vertical field of view used by the perspective scene camera. */
export const SCENE_CAMERA_FOV_DEGREES = 38;
const SCENE_CAMERA_MIN_DISTANCE = 4.5;
const SCENE_VIEWPORT_MIN_ASPECT = 0.75;
const SCENE_VIEWPORT_MAX_ASPECT = 2.4;
const SCENE_FLOOR_MARGIN = 0.55;
/** Visual chair overhang used only when framing persisted table geometry. */
export const SCENE_TABLE_VISUAL_MARGIN = 0.37;
/** Raised enough for zones to read, while retaining a three-quarter operational view. */
export const SCENE_CAMERA_ELEVATION = 1.15;
const SCENE_CAMERA_X_OFFSET = 0.72;
const SCENE_CAMERA_Z_OFFSET = 0.82;
/** Rendering-only floor treatment; it does not affect persisted logical coordinates. */
export const SCENE_FLOOR_RENDER_STYLE = {
  surface: "#091814",
  inlay: "#102521",
  border: "#183b35",
  gridPrimary: "#23584c",
  gridSecondary: "#14362f",
  gridOpacity: 0.28,
} as const;
/** A small, stable light rig for the demand-rendered restaurant preview. */
export const SCENE_LIGHTING = {
  ambient: { color: "#f2f0e8", intensity: 1.08 },
  hemisphere: { sky: "#fbfaf5", ground: "#183b35", intensity: 0.72 },
  key: { position: [5, 10, 4] as const, color: "#fbfaf5", intensity: 1.32 },
  fill: { position: [-5, 6, -2] as const, color: "#d8ddd6", intensity: 0.46 },
} as const;
/** Rendering-only wall layers retain authored geometry while adding readable depth. */
export const SCENE_WALL_RENDER_STYLE = {
  surface: "#3d6a60",
  cap: "#8eaaa0",
  edge: "#1c443c",
  door: "#183b35",
  windowFrame: "#11795f",
  windowLight: "#b8df5b",
} as const;
/** Rendering-only counter materials; logical transforms and dimensions are unchanged. */
export const SCENE_COUNTER_RENDER_STYLE = {
  KITCHEN_COUNTER: { cabinet: "#183b35", fascia: "#2d5a50", worktop: "#d8ddd6", edge: "#b8df5b", label: "#fbfaf5", labelOutline: "#102521" },
  SERVICE_COUNTER: { cabinet: "#11795f", fascia: "#f2f0e8", worktop: "#b8df5b", edge: "#183b35", label: "#102521", labelOutline: "#fbfaf5" },
} as const;
/** Rendering-only wall treatment for a stable, camera-aware architectural cutaway. */
export const SCENE_WALL_PRESENTATION = {
  minOpacity: 0.16,
  maxOpacity: 0.9,
  fadeStartDistance: 3.5,
  fadeEndDistance: 12,
} as const;
/** Lightweight procedural furniture palette for the read-only 3D restaurant view. */
export const SCENE_FURNITURE_STYLE = {
  tabletop: "#fbfaf5",
  tabletopEdge: "#b9cbc2",
  tableBase: "#234a42",
  chairSeat: "#82918b",
  chairFrame: "#102521",
  chairBack: "#2f5b51",
  accent: "#b8df5b",
} as const;
const SCENE_MAX_RENDERED_CHAIRS = 8;
export const LAYOUT_GRID_SIZE = 20;
const LAYOUT_MIN_WIDTH = 600;
const LAYOUT_MIN_HEIGHT = 320;
const LAYOUT_MOVEMENT_MARGIN = 100;

function within(value: number, min: number, max: number) { return Math.min(Math.max(value, min), max); }

function getCameraBasis(position: readonly [number, number, number], target: readonly [number, number, number]) {
  const distance = Math.hypot(target[0] - position[0], target[1] - position[1], target[2] - position[2]);
  if (distance < 0.0001) return null;
  const forward = { x: (target[0] - position[0]) / distance, y: (target[1] - position[1]) / distance, z: (target[2] - position[2]) / distance };
  const rightLength = Math.hypot(forward.z, forward.x);
  if (rightLength < 0.0001) return null;
  const right = { x: forward.z / rightLength, y: 0, z: -forward.x / rightLength };
  return {
    distance,
    forward,
    right,
    up: { x: right.y * forward.z - right.z * forward.y, y: right.z * forward.x - right.x * forward.z, z: right.x * forward.y - right.y * forward.x },
  };
}

/** Axis-aligned extent of a rotated table whose saved coordinates are top-left. */
export function getTableExtent(table: LayoutTable): LayoutExtent {
  const angle = (table.rotation * Math.PI) / 180;
  const halfWidth = table.width / 2;
  const halfHeight = table.height / 2;
  const radiusX = Math.abs(Math.cos(angle)) * halfWidth + Math.abs(Math.sin(angle)) * halfHeight;
  const radiusY = Math.abs(Math.sin(angle)) * halfWidth + Math.abs(Math.cos(angle)) * halfHeight;
  const centerX = table.posX + halfWidth;
  const centerY = table.posY + halfHeight;
  return { minX: centerX - radiusX, minY: centerY - radiusY, maxX: centerX + radiusX, maxY: centerY + radiusY, width: radiusX * 2, height: radiusY * 2, centerX, centerY };
}

/** Full visible extent, including negative positions, rotations and padding. */
export function getLayoutExtent(tables: LayoutTable[], padding = 0): LayoutExtent {
  if (tables.length === 0) return { minX: 0, minY: 0, maxX: LAYOUT_MIN_WIDTH, maxY: LAYOUT_MIN_HEIGHT, width: LAYOUT_MIN_WIDTH, height: LAYOUT_MIN_HEIGHT, centerX: LAYOUT_MIN_WIDTH / 2, centerY: LAYOUT_MIN_HEIGHT / 2 };
  const extents = tables.map(getTableExtent);
  const minX = Math.min(...extents.map((extent) => extent.minX)) - padding;
  const minY = Math.min(...extents.map((extent) => extent.minY)) - padding;
  const maxX = Math.max(...extents.map((extent) => extent.maxX)) + padding;
  const maxY = Math.max(...extents.map((extent) => extent.maxY)) + padding;
  return { minX, minY, maxX, maxY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY), centerX: (minX + maxX) / 2, centerY: (minY + maxY) / 2 };
}

/** Permitted editing area. It preserves existing negative positions and adds room around the authored plan. */
export function getLayoutBounds(tables: LayoutTable[], document?: FloorLayoutDocumentDto): LayoutBounds {
  const extent = getLayoutExtent(tables);
  const architecturePoints = document?.objects.flatMap((object) => object.kind === "WALL" ? [object.start, object.end] : object.kind === "COUNTER" ? [{ x: object.transform.x - object.dimensions.width / 2, y: object.transform.y - object.dimensions.height / 2 }, { x: object.transform.x + object.dimensions.width / 2, y: object.transform.y + object.dimensions.height / 2 }] : object.kind === "ZONE" ? object.polygon : []) ?? [];
  const minX = Math.min(-LAYOUT_MOVEMENT_MARGIN, extent.minX - LAYOUT_MOVEMENT_MARGIN, ...architecturePoints.map((point) => point.x - LAYOUT_MOVEMENT_MARGIN));
  const minY = Math.min(-LAYOUT_MOVEMENT_MARGIN, extent.minY - LAYOUT_MOVEMENT_MARGIN, ...architecturePoints.map((point) => point.y - LAYOUT_MOVEMENT_MARGIN));
  const maxX = Math.max(LAYOUT_MIN_WIDTH + LAYOUT_MOVEMENT_MARGIN, extent.maxX + LAYOUT_MOVEMENT_MARGIN, ...architecturePoints.map((point) => point.x + LAYOUT_MOVEMENT_MARGIN));
  const maxY = Math.max(LAYOUT_MIN_HEIGHT + LAYOUT_MOVEMENT_MARGIN, extent.maxY + LAYOUT_MOVEMENT_MARGIN, ...architecturePoints.map((point) => point.y + LAYOUT_MOVEMENT_MARGIN));
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

export function getFitTransform(tables: LayoutTable[], viewport: ViewportSize, padding = 28, document?: FloorLayoutDocumentDto): FitTransform {
  const extent = getLayoutExtent(tables, padding);
  const architecturePoints = document?.objects.flatMap((object) => object.kind === "WALL" ? [object.start, object.end] : object.kind === "COUNTER" ? [{ x: object.transform.x - object.dimensions.width / 2, y: object.transform.y - object.dimensions.height / 2 }, { x: object.transform.x + object.dimensions.width / 2, y: object.transform.y + object.dimensions.height / 2 }] : []) ?? [];
  const minX = Math.min(extent.minX, ...architecturePoints.map((point) => point.x - padding));
  const minY = Math.min(extent.minY, ...architecturePoints.map((point) => point.y - padding));
  const maxX = Math.max(extent.maxX, ...architecturePoints.map((point) => point.x + padding));
  const maxY = Math.max(extent.maxY, ...architecturePoints.map((point) => point.y + padding));
  const architectureExtent = { minX, minY, maxX, maxY, centerX: (minX + maxX) / 2, centerY: (minY + maxY) / 2, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
  const width = Math.max(1, viewport.width - padding * 2);
  const height = Math.max(1, viewport.height - padding * 2);
  return { scale: Math.min(width / architectureExtent.width, height / architectureExtent.height), centerX: architectureExtent.centerX, centerY: architectureExtent.centerY };
}

export function layoutToViewport(point: { x: number; y: number }, viewport: ViewportSize, fit: FitTransform, zoom: number, pan: ViewportPan) {
  const scale = fit.scale * zoom;
  return { x: viewport.width / 2 + pan.x + (point.x - fit.centerX) * scale, y: viewport.height / 2 + pan.y + (point.y - fit.centerY) * scale };
}

export function viewportToLayout(point: { x: number; y: number }, viewport: ViewportSize, fit: FitTransform, zoom: number, pan: ViewportPan) {
  const scale = fit.scale * zoom;
  return { x: fit.centerX + (point.x - viewport.width / 2 - pan.x) / scale, y: fit.centerY + (point.y - viewport.height / 2 - pan.y) / scale };
}

export function snapLayoutValue(value: number, enabled: boolean) { return enabled ? Math.round(value / LAYOUT_GRID_SIZE) * LAYOUT_GRID_SIZE : value; }

export function clampLayoutPosition(table: Pick<RestaurantTable, "width" | "height">, position: { posX: number; posY: number }, bounds: LayoutBounds, snapToGrid: boolean) {
  return { posX: within(snapLayoutValue(position.posX, snapToGrid), bounds.minX, Math.max(bounds.minX, bounds.maxX - table.width)), posY: within(snapLayoutValue(position.posY, snapToGrid), bounds.minY, Math.max(bounds.minY, bounds.maxY - table.height)) };
}

export function toSceneTables(tables: RestaurantTable[], bounds: LayoutBounds): SceneTable[] {
  return tables.map((table) => ({ ...table, sceneX: ((table.posX + table.width / 2 - bounds.minX) / bounds.width - 0.5) * SCENE_WIDTH, sceneZ: ((table.posY + table.height / 2 - bounds.minY) / bounds.height - 0.5) * SCENE_DEPTH, sceneWidth: Math.max(0.68, (table.width / bounds.width) * SCENE_WIDTH), sceneDepth: Math.max(0.68, (table.height / bounds.height) * SCENE_DEPTH) }));
}

export function worldToLayoutPosition(world: { x: number; z: number }, table: Pick<RestaurantTable, "width" | "height">, bounds: LayoutBounds, snapToGrid: boolean) {
  return clampLayoutPosition(table, { posX: (world.x / SCENE_WIDTH + 0.5) * bounds.width + bounds.minX - table.width / 2, posY: (world.z / SCENE_DEPTH + 0.5) * bounds.height + bounds.minY - table.height / 2 }, bounds, snapToGrid);
}

/**
 * Places a bounded number of chairs around a table without changing persisted
 * table geometry. Chair backs face outward so the seats face the tabletop.
 */
export function getSceneChairPositions(width: number, depth: number, capacity: number) {
  const chairCount = Math.max(1, Math.min(SCENE_MAX_RENDERED_CHAIRS, Math.round(Number.isFinite(capacity) ? capacity : 4)));
  const radiusX = Math.max(0.34, width / 2 + 0.25);
  const radiusZ = Math.max(0.34, depth / 2 + 0.25);
  return Array.from({ length: chairCount }, (_, index) => {
    const angle = -Math.PI / 2 + index * (Math.PI * 2 / chairCount);
    return { x: Math.cos(angle) * radiusX, z: Math.sin(angle) * radiusZ, rotation: Math.PI / 2 - angle };
  });
}

type LayoutWall = Extract<FloorLayoutDocumentDto["objects"][number], { kind: "WALL" }>;
type LayoutOpening = Extract<FloorLayoutDocumentDto["objects"][number], { kind: "OPENING" }>;
type LayoutZone = Extract<FloorLayoutDocumentDto["objects"][number], { kind: "ZONE" }>;
export type SceneWallSegment = { start: number; length: number };
export type SceneArchitectureWall = {
  id: string;
  sceneStartX: number;
  sceneStartZ: number;
  sceneLength: number;
  logicalLength: number;
  rotation: number;
  thickness: number;
  height: number;
  segments: SceneWallSegment[];
  openings: Array<LayoutOpening & { sceneOffset: number; sceneWidth: number }>;
};
export type SceneCounter = { id: string; fixtureType: string; label?: string; sceneX: number; sceneZ: number; width: number; depth: number; rotation: number; height: number };
export type SceneZone = { id: string; zoneType: LayoutZone["zoneType"]; label: string; vertices: Array<{ x: number; z: number }>; centerX: number; centerZ: number };
export type SceneFixtureKind = "PREP_BENCH" | "COOKING_STATION" | "LOW_STORAGE" | "SERVICE_SHELF" | "SERVICE_TERMINAL";
export type SceneFixture = { id: string; kind: SceneFixtureKind; zoneId?: string; anchorId?: string; sceneX: number; sceneZ: number; width: number; depth: number; rotation: number; height: number; elevation: number };
export type SceneFootprintBounds = { minX: number; minZ: number; maxX: number; maxZ: number; width: number; depth: number; centerX: number; centerZ: number };
export type SceneFloorFrame = { centerX: number; centerZ: number; width: number; depth: number };
export type SceneCameraFrame = { position: readonly [number, number, number]; target: readonly [number, number, number]; minDistance: number; maxDistance: number };
export type SceneCameraFrustumCoverage = { horizontal: number; vertical: number; fits: boolean };

/** Conservative preview-only clearance, expressed in normalized scene units. */
export const SCENE_FIXTURE_CLEARANCE = 0.18;
export const SCENE_FIXTURE_RENDER_STYLE = {
  bench: "#71827b",
  worktop: "#f2f0e8",
  frame: "#102521",
  cooking: "#254b42",
  cookingAccent: "#b8df5b",
  service: "#11795f",
  terminal: "#102521",
} as const;

export const SCENE_ZONE_STYLE = {
  KITCHEN: { fill: "#183b35", boundary: "#b8df5b", label: "#fbfaf5" },
  SERVICE: { fill: "#11795f", boundary: "#b8df5b", label: "#fbfaf5" },
  DINING: { fill: "#b8df5b", boundary: "#11795f", label: "#102521" },
  BAR: { fill: "#e67d5a", boundary: "#fbfaf5", label: "#102521" },
  WAITING: { fill: "#f2f0e8", boundary: "#11795f", label: "#102521" },
  STORAGE: { fill: "#66736e", boundary: "#b8df5b", label: "#fbfaf5" },
} as const;

/** Read-only 3D treatment: stronger than 2D, while remaining floor-level and restrained. */
export const SCENE_ZONE_RENDER_STYLE = {
  KITCHEN: { ...SCENE_ZONE_STYLE.KITCHEN, fillOpacity: 0.34, boundaryOpacity: 0.96, labelOutline: "#102521" },
  SERVICE: { ...SCENE_ZONE_STYLE.SERVICE, fillOpacity: 0.28, boundaryOpacity: 0.94, labelOutline: "#102521" },
  DINING: { ...SCENE_ZONE_STYLE.DINING, fillOpacity: 0.18, boundaryOpacity: 0.9, labelOutline: "#fbfaf5" },
  BAR: { ...SCENE_ZONE_STYLE.BAR, fillOpacity: 0.22, boundaryOpacity: 0.94, labelOutline: "#fbfaf5" },
  WAITING: { ...SCENE_ZONE_STYLE.WAITING, fillOpacity: 0.18, boundaryOpacity: 0.88, labelOutline: "#fbfaf5" },
  STORAGE: { ...SCENE_ZONE_STYLE.STORAGE, fillOpacity: 0.25, boundaryOpacity: 0.92, labelOutline: "#102521" },
} as const;

export function getSceneCounterRenderStyle(fixtureType: string) {
  return fixtureType === "KITCHEN_COUNTER" ? SCENE_COUNTER_RENDER_STYLE.KITCHEN_COUNTER : SCENE_COUNTER_RENDER_STYLE.SERVICE_COUNTER;
}

function rotatedFootprint(width: number, depth: number, rotation: number) {
  return {
    x: Math.abs(Math.cos(rotation)) * width / 2 + Math.abs(Math.sin(rotation)) * depth / 2,
    z: Math.abs(Math.sin(rotation)) * width / 2 + Math.abs(Math.cos(rotation)) * depth / 2,
  };
}

/**
 * Returns the rendered footprint of the persisted plan. This only affects
 * camera framing: saved logical coordinates remain unchanged.
 */
export function getSceneContentBounds(tables: SceneTable[], architecture: SceneArchitectureWall[], counters: SceneCounter[], zones: SceneZone[] = []): SceneFootprintBounds {
  const extents: Array<{ minX: number; minZ: number; maxX: number; maxZ: number }> = [];
  for (const table of tables) {
    const footprint = rotatedFootprint(table.sceneWidth, table.sceneDepth, (-table.rotation * Math.PI) / 180);
    extents.push({ minX: table.sceneX - footprint.x - SCENE_TABLE_VISUAL_MARGIN, maxX: table.sceneX + footprint.x + SCENE_TABLE_VISUAL_MARGIN, minZ: table.sceneZ - footprint.z - SCENE_TABLE_VISUAL_MARGIN, maxZ: table.sceneZ + footprint.z + SCENE_TABLE_VISUAL_MARGIN });
  }
  for (const wall of architecture) {
    const endX = wall.sceneStartX + Math.cos(wall.rotation) * wall.sceneLength;
    const endZ = wall.sceneStartZ - Math.sin(wall.rotation) * wall.sceneLength;
    const margin = wall.thickness / 2;
    extents.push({ minX: Math.min(wall.sceneStartX, endX) - margin, maxX: Math.max(wall.sceneStartX, endX) + margin, minZ: Math.min(wall.sceneStartZ, endZ) - margin, maxZ: Math.max(wall.sceneStartZ, endZ) + margin });
  }
  for (const counter of counters) {
    const footprint = rotatedFootprint(counter.width, counter.depth, counter.rotation);
    extents.push({ minX: counter.sceneX - footprint.x, maxX: counter.sceneX + footprint.x, minZ: counter.sceneZ - footprint.z, maxZ: counter.sceneZ + footprint.z });
  }
  for (const zone of zones) {
    extents.push({ minX: Math.min(...zone.vertices.map((vertex) => vertex.x)), maxX: Math.max(...zone.vertices.map((vertex) => vertex.x)), minZ: Math.min(...zone.vertices.map((vertex) => vertex.z)), maxZ: Math.max(...zone.vertices.map((vertex) => vertex.z)) });
  }
  if (extents.length === 0) {
    return { minX: -SCENE_WIDTH / 2, maxX: SCENE_WIDTH / 2, minZ: -SCENE_DEPTH / 2, maxZ: SCENE_DEPTH / 2, width: SCENE_WIDTH, depth: SCENE_DEPTH, centerX: 0, centerZ: 0 };
  }
  const minX = Math.min(...extents.map((extent) => extent.minX));
  const maxX = Math.max(...extents.map((extent) => extent.maxX));
  const minZ = Math.min(...extents.map((extent) => extent.minZ));
  const maxZ = Math.max(...extents.map((extent) => extent.maxZ));
  return { minX, maxX, minZ, maxZ, width: Math.max(0.1, maxX - minX), depth: Math.max(0.1, maxZ - minZ), centerX: (minX + maxX) / 2, centerZ: (minZ + maxZ) / 2 };
}

/** Rendering-only floor extent derived from authored content, never persisted geometry. */
export function getSceneFloorFrame(tables: SceneTable[] = [], architecture: SceneArchitectureWall[] = [], counters: SceneCounter[] = [], zones: SceneZone[] = []): SceneFloorFrame {
  const footprint = getSceneContentBounds(tables, architecture, counters, zones);
  const margin = Math.max(SCENE_FLOOR_MARGIN, Math.min(1.1, Math.max(footprint.width, footprint.depth) * 0.08));
  return { centerX: footprint.centerX, centerZ: footprint.centerZ, width: Math.max(2, footprint.width + margin * 2), depth: Math.max(2, footprint.depth + margin * 2) };
}

/** Elevated three-quarter framing derived from the authored footprint and live canvas aspect ratio. */
export function getSceneCameraFrame(tables: SceneTable[] = [], architecture: SceneArchitectureWall[] = [], counters: SceneCounter[] = [], zones: SceneZone[] = [], viewportAspect = SCENE_WIDTH / SCENE_DEPTH) {
  const footprint = getSceneContentBounds(tables, architecture, counters, zones);
  const directionLength = Math.hypot(SCENE_CAMERA_X_OFFSET, SCENE_CAMERA_ELEVATION, SCENE_CAMERA_Z_OFFSET);
  const target = [footprint.centerX, 0, footprint.centerZ] as const;
  const direction = [target[0] + SCENE_CAMERA_X_OFFSET / directionLength, SCENE_CAMERA_ELEVATION / directionLength, target[2] + SCENE_CAMERA_Z_OFFSET / directionLength] as const;
  const basis = getCameraBasis(direction, target);
  const aspect = within(viewportAspect, SCENE_VIEWPORT_MIN_ASPECT, SCENE_VIEWPORT_MAX_ASPECT);
  const verticalTangent = Math.tan(SCENE_CAMERA_FOV_DEGREES * Math.PI / 360);
  const horizontalTangent = verticalTangent * aspect;
  let distance = SCENE_CAMERA_MIN_DISTANCE;
  if (basis) {
    for (const [x, z] of [[footprint.minX, footprint.minZ], [footprint.minX, footprint.maxZ], [footprint.maxX, footprint.minZ], [footprint.maxX, footprint.maxZ]]) {
      const relativeX = x - target[0];
      const relativeZ = z - target[2];
      const depthOffset = relativeX * basis.forward.x + relativeZ * basis.forward.z;
      const horizontalOffset = Math.abs(relativeX * basis.right.x + relativeZ * basis.right.z);
      const verticalOffset = Math.abs(relativeX * basis.up.x + relativeZ * basis.up.z);
      distance = Math.max(distance, horizontalOffset / (SCENE_CAMERA_CONTENT_COVERAGE * horizontalTangent) - depthOffset, verticalOffset / (SCENE_CAMERA_CONTENT_COVERAGE * verticalTangent) - depthOffset);
    }
  }
  const offsetDistance = distance / directionLength;
  return {
    position: [footprint.centerX + offsetDistance * SCENE_CAMERA_X_OFFSET, offsetDistance * SCENE_CAMERA_ELEVATION, footprint.centerZ + offsetDistance * SCENE_CAMERA_Z_OFFSET] as const,
    target,
    minDistance: Math.max(2.5, distance * 0.48),
    maxDistance: distance * 2.1,
  };
}

/** Stable frame identity: selection and status updates do not reset a user-controlled orbit. */
export function getSceneCameraFrameKey(frame: SceneCameraFrame) {
  return [...frame.position, ...frame.target, frame.minDistance, frame.maxDistance].map((value) => value.toFixed(4)).join(":");
}

/**
 * Reports the footprint's largest projected half-frustum usage for the current
 * elevated camera pose. It is diagnostic only; it never changes saved geometry.
 */
export function getSceneCameraFrustumCoverage(frame: SceneCameraFrame, footprint: SceneFootprintBounds, viewportAspect = SCENE_WIDTH / SCENE_DEPTH): SceneCameraFrustumCoverage {
  const basis = getCameraBasis(frame.position, frame.target);
  if (!basis) return { horizontal: Infinity, vertical: Infinity, fits: false };
  const aspect = within(viewportAspect, SCENE_VIEWPORT_MIN_ASPECT, SCENE_VIEWPORT_MAX_ASPECT);
  const verticalTangent = Math.tan(SCENE_CAMERA_FOV_DEGREES * Math.PI / 360);
  const horizontalTangent = verticalTangent * aspect;
  let horizontal = 0;
  let vertical = 0;
  for (const [x, z] of [[footprint.minX, footprint.minZ], [footprint.minX, footprint.maxZ], [footprint.maxX, footprint.minZ], [footprint.maxX, footprint.maxZ]]) {
    const relativeX = x - frame.target[0];
    const relativeZ = z - frame.target[2];
    const depth = basis.distance + relativeX * basis.forward.x + relativeZ * basis.forward.z;
    if (depth <= 0) return { horizontal: Infinity, vertical: Infinity, fits: false };
    horizontal = Math.max(horizontal, Math.abs(relativeX * basis.right.x + relativeZ * basis.right.z) / (depth * horizontalTangent));
    vertical = Math.max(vertical, Math.abs(relativeX * basis.up.x + relativeZ * basis.up.z) / (depth * verticalTangent));
  }
  return { horizontal, vertical, fits: horizontal <= 1 && vertical <= 1 };
}

/**
 * Fades only nearby, camera-facing wall planes. The continuous falloff avoids
 * abrupt transparency changes while orbiting and leaves distant room edges legible.
 */
export function getSceneWallOpacity(wall: Pick<SceneArchitectureWall, "sceneStartX" | "sceneStartZ" | "sceneLength" | "rotation">, camera: { x: number; z: number }, target: { x: number; z: number } = { x: 0, z: 0 }) {
  const centerX = wall.sceneStartX + Math.cos(wall.rotation) * wall.sceneLength / 2;
  const centerZ = wall.sceneStartZ - Math.sin(wall.rotation) * wall.sceneLength / 2;
  const cameraX = camera.x - centerX;
  const cameraZ = camera.z - centerZ;
  const distance = Math.hypot(cameraX, cameraZ) || 1;
  const normalX = Math.sin(wall.rotation);
  const normalZ = Math.cos(wall.rotation);
  const facing = Math.abs((cameraX * normalX + cameraZ * normalZ) / distance);
  const distanceProgress = within((distance - SCENE_WALL_PRESENTATION.fadeStartDistance) / (SCENE_WALL_PRESENTATION.fadeEndDistance - SCENE_WALL_PRESENTATION.fadeStartDistance), 0, 1);
  const nearby = 1 - distanceProgress * distanceProgress * (3 - 2 * distanceProgress);
  const viewX = target.x - camera.x;
  const viewZ = target.z - camera.z;
  const viewDistance = Math.hypot(viewX, viewZ) || 1;
  const wallDepth = ((centerX - camera.x) * viewX + (centerZ - camera.z) * viewZ) / viewDistance;
  const foreground = wallDepth <= 0 ? 0 : within((viewDistance - wallDepth - viewDistance * 0.1) / Math.max(0.5, viewDistance * 0.35), 0, 1);
  const cutaway = facing * Math.max(nearby, foreground);
  return SCENE_WALL_PRESENTATION.maxOpacity - (SCENE_WALL_PRESENTATION.maxOpacity - SCENE_WALL_PRESENTATION.minOpacity) * cutaway;
}

/** Sizes a compact, single-line operational table label without enabling text wrapping. */
export function getSceneTableLabelMetrics(table: Pick<SceneTable, "sceneWidth" | "sceneDepth">, label: string) {
  const shortSide = Math.min(table.sceneWidth, table.sceneDepth);
  const longestSide = Math.max(table.sceneWidth, table.sceneDepth);
  const characterCount = Math.max(1, label.length);
  const fontSize = Math.min(0.27, Math.max(0.15, Math.min(shortSide * 0.28, (longestSide * 0.9 - 0.1) / (characterCount * 0.54))));
  const textWidth = fontSize * characterCount * 0.54;
  return { fontSize, backgroundWidth: Math.min(longestSide * 0.9, textWidth + 0.1), backgroundHeight: fontSize + 0.1, height: 0.34 };
}

function layoutPointToScene(point: { x: number; y: number }, bounds: LayoutBounds) {
  return {
    x: ((point.x - bounds.minX) / bounds.width - 0.5) * SCENE_WIDTH,
    z: ((point.y - bounds.minY) / bounds.height - 0.5) * SCENE_DEPTH,
  };
}

/** Derives read-only scene geometry directly from the persisted planner document. */
export function toSceneArchitecture(document: FloorLayoutDocumentDto | undefined, bounds: LayoutBounds): SceneArchitectureWall[] {
  if (!document) return [];
  const walls = document.objects.filter((object): object is LayoutWall => object.kind === "WALL");
  const wallIds = new Set(walls.map((wall) => wall.id));
  const openings = document.objects.filter((object): object is LayoutOpening => object.kind === "OPENING" && wallIds.has(object.wallId));
  return walls.flatMap((wall) => {
    const logicalLength = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
    if (!Number.isFinite(logicalLength) || logicalLength <= 0) return [];
    const start = layoutPointToScene(wall.start, bounds);
    const end = layoutPointToScene(wall.end, bounds);
    const sceneLength = Math.hypot(end.x - start.x, end.z - start.z);
    if (!Number.isFinite(sceneLength) || sceneLength <= 0) return [];
    const attached = openings
      .filter((opening) => opening.wallId === wall.id && opening.offset >= 0 && opening.width > 0 && opening.offset + opening.width <= logicalLength)
      .sort((left, right) => left.offset - right.offset);
    const validOpenings = attached.filter((opening, index) => index === 0 || opening.offset >= attached[index - 1].offset + attached[index - 1].width);
    const segments: SceneWallSegment[] = [];
    let cursor = 0;
    for (const opening of validOpenings) {
      const startOffset = (opening.offset / logicalLength) * sceneLength;
      if (startOffset > cursor) segments.push({ start: cursor, length: startOffset - cursor });
      cursor = ((opening.offset + opening.width) / logicalLength) * sceneLength;
    }
    if (cursor < sceneLength) segments.push({ start: cursor, length: sceneLength - cursor });
    const thickness = Math.max(0.06, (wall.thickness / Math.min(bounds.width, bounds.height)) * Math.min(SCENE_WIDTH, SCENE_DEPTH));
    return [{
      id: wall.id,
      sceneStartX: start.x,
      sceneStartZ: start.z,
      sceneLength,
      logicalLength,
      rotation: -Math.atan2(end.z - start.z, end.x - start.x),
      thickness,
      height: Math.max(0.35, Math.min(2.2, wall.height * ARCHITECTURE_PREVIEW_VERTICAL_SCALE)),
      segments,
      openings: validOpenings.map((opening) => ({ ...opening, sceneOffset: (opening.offset / logicalLength) * sceneLength, sceneWidth: (opening.width / logicalLength) * sceneLength })),
    }];
  });
}

export function toSceneCounters(document: FloorLayoutDocumentDto | undefined, bounds: LayoutBounds): SceneCounter[] {
  if (!document) return [];
  return document.objects.flatMap((object) => {
    if (object.kind !== "COUNTER" || !Number.isFinite(object.transform.x) || !Number.isFinite(object.transform.y) || !Number.isFinite(object.transform.rotation) || !Number.isFinite(object.dimensions.width) || !Number.isFinite(object.dimensions.height) || object.dimensions.width <= 0 || object.dimensions.height <= 0) return [];
    const point = layoutPointToScene(object.transform, bounds);
    return [{ id: object.id, fixtureType: object.fixtureType, label: object.label, sceneX: point.x, sceneZ: point.z, width: Math.max(0.12, object.dimensions.width / bounds.width * SCENE_WIDTH), depth: Math.max(0.12, object.dimensions.height / bounds.height * SCENE_DEPTH), rotation: -object.transform.rotation * Math.PI / 180, height: ARCHITECTURE_PREVIEW_COUNTER_HEIGHT }];
  });
}

function polygonAreaTwice(vertices: Array<{ x: number; z: number }>) {
  return vertices.reduce((sum, vertex, index) => {
    const next = vertices[(index + 1) % vertices.length];
    return sum + vertex.x * next.z - next.x * vertex.z;
  }, 0);
}

function segmentsIntersect(firstStart: { x: number; z: number }, firstEnd: { x: number; z: number }, secondStart: { x: number; z: number }, secondEnd: { x: number; z: number }) {
  const cross = (origin: { x: number; z: number }, left: { x: number; z: number }, right: { x: number; z: number }) => (left.x - origin.x) * (right.z - origin.z) - (left.z - origin.z) * (right.x - origin.x);
  const first = cross(firstStart, firstEnd, secondStart);
  const second = cross(firstStart, firstEnd, secondEnd);
  const third = cross(secondStart, secondEnd, firstStart);
  const fourth = cross(secondStart, secondEnd, firstEnd);
  return ((first > 0 && second < 0) || (first < 0 && second > 0)) && ((third > 0 && fourth < 0) || (third < 0 && fourth > 0));
}

function isSimplePolygon(vertices: Array<{ x: number; z: number }>) {
  return vertices.every((start, index) => {
    const end = vertices[(index + 1) % vertices.length];
    if (Math.hypot(end.x - start.x, end.z - start.z) <= 0.000001) return false;
    return vertices.every((otherStart, otherIndex) => {
      const otherEnd = vertices[(otherIndex + 1) % vertices.length];
      const adjacent = index === otherIndex || (index + 1) % vertices.length === otherIndex || (otherIndex + 1) % vertices.length === index;
      return adjacent || !segmentsIntersect(start, end, otherStart, otherEnd);
    });
  });
}

function polygonCenter(vertices: Array<{ x: number; z: number }>, areaTwice: number) {
  if (Math.abs(areaTwice) <= 0.000001) return { x: 0, z: 0 };
  const center = vertices.reduce((sum, vertex, index) => {
    const next = vertices[(index + 1) % vertices.length];
    const cross = vertex.x * next.z - next.x * vertex.z;
    return { x: sum.x + (vertex.x + next.x) * cross, z: sum.z + (vertex.z + next.z) * cross };
  }, { x: 0, z: 0 });
  return { x: center.x / (3 * areaTwice), z: center.z / (3 * areaTwice) };
}

function isPointInPolygon(point: { x: number; z: number }, vertices: Array<{ x: number; z: number }>) {
  return vertices.reduce((inside, vertex, index) => {
    const previous = vertices[(index + vertices.length - 1) % vertices.length];
    const crosses = (vertex.z > point.z) !== (previous.z > point.z) && point.x < ((previous.x - vertex.x) * (point.z - vertex.z)) / (previous.z - vertex.z) + vertex.x;
    return crosses ? !inside : inside;
  }, false);
}

type SceneRectangle = Pick<SceneFixture, "sceneX" | "sceneZ" | "width" | "depth" | "rotation">;

function getRectangleVertices(rectangle: SceneRectangle) {
  const cos = Math.cos(rectangle.rotation);
  const sin = Math.sin(rectangle.rotation);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => ({
    x: rectangle.sceneX + (x * rectangle.width / 2) * cos + (z * rectangle.depth / 2) * sin,
    z: rectangle.sceneZ - (x * rectangle.width / 2) * sin + (z * rectangle.depth / 2) * cos,
  }));
}

function getRectangleAxes(vertices: Array<{ x: number; z: number }>) {
  return vertices.slice(0, 2).map((vertex, index) => {
    const next = vertices[(index + 1) % vertices.length];
    const length = Math.hypot(next.x - vertex.x, next.z - vertex.z) || 1;
    return { x: -(next.z - vertex.z) / length, z: (next.x - vertex.x) / length };
  });
}

function rectanglesOverlap(first: SceneRectangle, second: SceneRectangle) {
  const firstVertices = getRectangleVertices(first);
  const secondVertices = getRectangleVertices(second);
  return [...getRectangleAxes(firstVertices), ...getRectangleAxes(secondVertices)].every((axis) => {
    const project = (vertices: Array<{ x: number; z: number }>) => vertices.map((vertex) => vertex.x * axis.x + vertex.z * axis.z);
    const firstProjection = project(firstVertices);
    const secondProjection = project(secondVertices);
    return Math.max(...firstProjection) >= Math.min(...secondProjection) && Math.max(...secondProjection) >= Math.min(...firstProjection);
  });
}

function distanceToSegment(point: { x: number; z: number }, start: { x: number; z: number }, end: { x: number; z: number }) {
  const lengthSquared = (end.x - start.x) ** 2 + (end.z - start.z) ** 2;
  if (lengthSquared <= 0.000001) return Math.hypot(point.x - start.x, point.z - start.z);
  const progress = within(((point.x - start.x) * (end.x - start.x) + (point.z - start.z) * (end.z - start.z)) / lengthSquared, 0, 1);
  return Math.hypot(point.x - (start.x + (end.x - start.x) * progress), point.z - (start.z + (end.z - start.z) * progress));
}

function fixtureFitsZone(fixture: SceneRectangle, zone: SceneZone) {
  const vertices = getRectangleVertices(fixture);
  const edges = zone.vertices.map((vertex, index) => [vertex, zone.vertices[(index + 1) % zone.vertices.length]] as const);
  return vertices.every((vertex) => isPointInPolygon(vertex, zone.vertices) && edges.every(([start, end]) => distanceToSegment(vertex, start, end) >= SCENE_FIXTURE_CLEARANCE))
    && vertices.every((vertex, index) => edges.every(([start, end]) => !segmentsIntersect(vertex, vertices[(index + 1) % vertices.length], start, end)));
}

function getWallObstacle(wall: SceneArchitectureWall): SceneRectangle {
  const centerX = wall.sceneStartX + Math.cos(wall.rotation) * wall.sceneLength / 2;
  const centerZ = wall.sceneStartZ - Math.sin(wall.rotation) * wall.sceneLength / 2;
  return { sceneX: centerX, sceneZ: centerZ, width: wall.sceneLength + SCENE_FIXTURE_CLEARANCE * 2, depth: wall.thickness + SCENE_FIXTURE_CLEARANCE * 2, rotation: wall.rotation };
}

function getFixtureRotation(zone: SceneZone) {
  const edge = zone.vertices.reduce<{ start: { x: number; z: number }; end: { x: number; z: number }; length: number } | undefined>((longest, start, index) => {
    const end = zone.vertices[(index + 1) % zone.vertices.length];
    const length = Math.hypot(end.x - start.x, end.z - start.z);
    return !longest || length > longest.length ? { start, end, length } : longest;
  }, undefined);
  return edge ? -Math.atan2(edge.end.z - edge.start.z, edge.end.x - edge.start.x) : 0;
}

function offsetFixture(zone: SceneZone, fixture: Omit<SceneFixture, "sceneX" | "sceneZ" | "rotation">, localX: number, localZ: number) {
  const rotation = getFixtureRotation(zone);
  return {
    ...fixture,
    sceneX: zone.centerX + localX * Math.cos(rotation) + localZ * Math.sin(rotation),
    sceneZ: zone.centerZ - localX * Math.sin(rotation) + localZ * Math.cos(rotation),
    rotation,
  };
}

function canPlaceFixture(fixture: SceneFixture, zone: SceneZone, obstacles: SceneRectangle[]) {
  return fixtureFitsZone(fixture, zone) && !obstacles.some((obstacle) => rectanglesOverlap(fixture, obstacle));
}

/**
 * Creates a capped, deterministic set of non-persisted environment fixtures.
 * Rejected candidates are deliberately omitted rather than moved or rescaled.
 */
export function getSceneFixtures(tables: SceneTable[], architecture: SceneArchitectureWall[], counters: SceneCounter[], zones: SceneZone[]): SceneFixture[] {
  const obstacles: SceneRectangle[] = [
    ...tables.map((table) => ({ sceneX: table.sceneX, sceneZ: table.sceneZ, width: table.sceneWidth + SCENE_FIXTURE_CLEARANCE * 2, depth: table.sceneDepth + SCENE_FIXTURE_CLEARANCE * 2, rotation: (-table.rotation * Math.PI) / 180 })),
    ...counters.map((counter) => ({ sceneX: counter.sceneX, sceneZ: counter.sceneZ, width: counter.width + SCENE_FIXTURE_CLEARANCE * 2, depth: counter.depth + SCENE_FIXTURE_CLEARANCE * 2, rotation: counter.rotation })),
    ...architecture.map(getWallObstacle),
  ];
  const fixtures: SceneFixture[] = [];
  const place = (zone: SceneZone, candidates: Array<{ fixture: Omit<SceneFixture, "sceneX" | "sceneZ" | "rotation">; positions: Array<readonly [number, number]> }>, limit: number) => {
    for (const candidate of candidates) {
      if (fixtures.filter((fixture) => fixture.zoneId === zone.id).length >= limit) break;
      const placed = candidate.positions
        .map(([x, z]) => offsetFixture(zone, candidate.fixture, x, z))
        .find((fixture) => canPlaceFixture(fixture, zone, [...obstacles, ...fixtures]));
      if (!placed) continue;
      fixtures.push(placed);
    }
  };

  for (const zone of zones.filter((candidate) => candidate.zoneType === "KITCHEN")) {
    place(zone, [
      { fixture: { id: `${zone.id}:prep`, kind: "PREP_BENCH", zoneId: zone.id, width: 1.1, depth: 0.38, height: 0.56, elevation: 0 }, positions: [[0, 0], [-0.72, 0], [0.72, 0]] },
      { fixture: { id: `${zone.id}:cook`, kind: "COOKING_STATION", zoneId: zone.id, width: 0.64, depth: 0.56, height: 0.62, elevation: 0 }, positions: [[0, 0.68], [0, -0.68], [0.8, 0]] },
      { fixture: { id: `${zone.id}:storage`, kind: "LOW_STORAGE", zoneId: zone.id, width: 0.58, depth: 0.34, height: 0.42, elevation: 0 }, positions: [[-0.82, 0.58], [0.82, -0.58]] },
    ], 2);
  }

  const serviceZones = zones.filter((zone) => zone.zoneType === "SERVICE");
  const serviceCounters = counters.filter((counter) => counter.fixtureType === "SERVICE_COUNTER");
  for (const counter of serviceCounters) {
    const zone = serviceZones.find((candidate) => isPointInPolygon({ x: counter.sceneX, z: counter.sceneZ }, candidate.vertices));
    const terminal: SceneFixture = { id: `${counter.id}:terminal`, kind: "SERVICE_TERMINAL", zoneId: zone?.id, anchorId: counter.id, sceneX: counter.sceneX + Math.cos(counter.rotation) * counter.width * 0.2, sceneZ: counter.sceneZ - Math.sin(counter.rotation) * counter.width * 0.2, width: 0.18, depth: 0.12, rotation: counter.rotation, height: 0.18, elevation: counter.height };
    fixtures.push(terminal);
  }
  for (const zone of serviceZones) {
    if (fixtures.some((fixture) => fixture.zoneId === zone.id && fixture.kind === "SERVICE_TERMINAL")) continue;
    place(zone, [{ fixture: { id: `${zone.id}:shelf`, kind: "SERVICE_SHELF", zoneId: zone.id, width: 0.72, depth: 0.26, height: 0.5, elevation: 0 }, positions: [[0, 0], [-0.5, 0], [0.5, 0]] }], 1);
  }
  return fixtures;
}

/** Finds a stable interior label anchor without changing the saved polygon. */
export function getSceneZoneLabelPosition(vertices: Array<{ x: number; z: number }>, centroid: { x: number; z: number }) {
  if (isPointInPolygon(centroid, vertices)) return centroid;
  const minZ = Math.min(...vertices.map((vertex) => vertex.z));
  const maxZ = Math.max(...vertices.map((vertex) => vertex.z));
  const epsilon = Math.max(0.000001, (maxZ - minZ) * 0.00001);
  const scanlines = [centroid.z, (minZ + maxZ) / 2, ...vertices.map((vertex, index) => (vertex.z + vertices[(index + 1) % vertices.length].z) / 2)];
  let best: { x: number; z: number; span: number } | undefined;
  for (const candidate of scanlines) {
    const z = Math.min(maxZ - epsilon, Math.max(minZ + epsilon, candidate));
    const intersections = vertices.flatMap((vertex, index) => {
      const next = vertices[(index + 1) % vertices.length];
      if ((vertex.z > z) === (next.z > z)) return [];
      return [vertex.x + ((z - vertex.z) * (next.x - vertex.x)) / (next.z - vertex.z)];
    }).sort((left, right) => left - right);
    for (let index = 0; index + 1 < intersections.length; index += 2) {
      const span = intersections[index + 1] - intersections[index];
      const point = { x: intersections[index] + span / 2, z };
      if (span > 0 && isPointInPolygon(point, vertices) && (!best || span > best.span)) best = { ...point, span };
    }
  }
  return best ? { x: best.x, z: best.z } : centroid;
}

/** Sizes floor labels from the rendered footprint without letting them dominate the scene. */
export function getSceneZoneLabelMetrics(vertices: Array<{ x: number; z: number }>) {
  const width = Math.max(...vertices.map((vertex) => vertex.x)) - Math.min(...vertices.map((vertex) => vertex.x));
  const depth = Math.max(...vertices.map((vertex) => vertex.z)) - Math.min(...vertices.map((vertex) => vertex.z));
  const shortSide = Math.min(width, depth);
  return { fontSize: Math.min(0.23, Math.max(0.165, shortSide * 0.2)), maxWidth: Math.max(0.58, shortSide * 0.82) };
}

/** Projects valid saved zone polygons directly into the read-only scene. */
export function toSceneZones(document: FloorLayoutDocumentDto | undefined, bounds: LayoutBounds): SceneZone[] {
  if (!document) return [];
  return document.objects.flatMap((object) => {
    if (object.kind !== "ZONE" || object.polygon.length < 3 || object.polygon.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) return [];
    const vertices = object.polygon.map((point) => layoutPointToScene(point, bounds));
    const areaTwice = polygonAreaTwice(vertices);
    if (!Number.isFinite(areaTwice) || Math.abs(areaTwice) <= 0.000001 || !isSimplePolygon(vertices)) return [];
    const center = getSceneZoneLabelPosition(vertices, polygonCenter(vertices, areaTwice));
    if (!Number.isFinite(center.x) || !Number.isFinite(center.z)) return [];
    return [{ id: object.id, zoneType: object.zoneType, label: object.label, vertices, centerX: center.x, centerZ: center.z }];
  });
}

export const TABLE_STATUS_META = {
  AVAILABLE: { label: "Available", color: "#34d399", className: "border-emerald-400/70 bg-emerald-400/15 text-emerald-100" },
  OCCUPIED: { label: "Occupied", color: "#22d3ee", className: "border-cyan-400/70 bg-cyan-400/15 text-cyan-50" },
  RESERVED: { label: "Reserved", color: "#fbbf24", className: "border-amber-400/70 bg-amber-400/15 text-amber-50" },
  CLEANING: { label: "Cleaning", color: "#94a3b8", className: "border-slate-400/70 bg-slate-400/15 text-slate-100" },
  OUT_OF_SERVICE: { label: "Out of service", color: "#fb7185", className: "border-rose-400/70 bg-rose-400/15 text-rose-50" },
} as const;

export type SceneTableStatusSummary = { total: number; available: number; occupied: number; reserved: number };
export const SCENE_TABLE_STATUS_FILTERS = ["ALL", "AVAILABLE", "OCCUPIED", "RESERVED"] as const;
export type SceneTableStatusFilter = (typeof SCENE_TABLE_STATUS_FILTERS)[number];

/** Operational counts only: architectural objects and unknown statuses never inflate a status bucket. */
export function getSceneTableStatusSummary(tables: Array<Pick<RestaurantTable, "status">>): SceneTableStatusSummary {
  return tables.reduce<SceneTableStatusSummary>((summary, table) => {
    summary.total += 1;
    if (table.status === "AVAILABLE") summary.available += 1;
    if (table.status === "OCCUPIED") summary.occupied += 1;
    if (table.status === "RESERVED") summary.reserved += 1;
    return summary;
  }, { total: 0, available: 0, occupied: 0, reserved: 0 });
}

/** Presentation-only matching: every table remains in the scene and remains selectable. */
export function getSceneTableStatusFilterMatch(status: RestaurantTable["status"], filter: SceneTableStatusFilter) {
  return filter === "ALL" || status === filter;
}

export function getSceneTableFilterPresentation(status: RestaurantTable["status"], filter: SceneTableStatusFilter, selected: boolean) {
  const matches = getSceneTableStatusFilterMatch(status, filter);
  return { matches, deEmphasized: !matches && !selected };
}

/** Keeps selection through a 2D/3D swap while safely hiding a table removed by a refresh. */
export function getSceneSelectedTableId<T extends { id: string }>(selectedTableId: string | null, tables: T[]) {
  return selectedTableId && tables.some((table) => table.id === selectedTableId) ? selectedTableId : null;
}

export function tableLabel(table: RestaurantTable) { return table.name || `Table ${table.number}`; }

/** Presentation-only mapping that keeps the 3D identifier tied to the saved table number. */
export function getSceneTablePresentation(table: Pick<RestaurantTable, "number" | "status">) {
  const status = TABLE_STATUS_META[table.status];
  return { label: `Table ${table.number}`, statusLabel: status.label, statusColor: status.color };
}
