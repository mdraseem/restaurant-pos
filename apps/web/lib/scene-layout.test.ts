import assert from "node:assert/strict";
import test from "node:test";
import type { RestaurantTable } from "@/hooks/use-tables";
import type { FloorLayoutDocumentDto } from "@nodedr-restaurant/types";
import {
  clampLayoutPosition,
  getSceneContentBounds,
  getSceneCameraFrame,
  getSceneCameraFrustumCoverage,
  getSceneCameraFrameKey,
  getSceneChairPositions,
  getSceneCounterRenderStyle,
  getSceneFixtures,
  getSceneFloorFrame,
  getSceneTableFilterPresentation,
  getSceneSelectedTableId,
  getSceneTableStatusFilterMatch,
  getSceneTableStatusSummary,
  getSceneTableLabelMetrics,
  getSceneTablePresentation,
  getSceneWallOpacity,
  getSceneZoneLabelMetrics,
  getSceneZoneLabelPosition,
  getFitTransform,
  getLayoutBounds,
  getLayoutExtent,
  getTableExtent,
  layoutToViewport,
  toSceneArchitecture,
  toSceneCounters,
  toSceneZones,
  toSceneTables,
  viewportToLayout,
  worldToLayoutPosition,
  SCENE_CAMERA_CONTENT_COVERAGE,
  SCENE_CAMERA_ELEVATION,
  SCENE_CAMERA_FOV_DEGREES,
  SCENE_COUNTER_RENDER_STYLE,
  SCENE_DEPTH,
  SCENE_FLOOR_RENDER_STYLE,
  SCENE_FURNITURE_STYLE,
  SCENE_LIGHTING,
  SCENE_TABLE_VISUAL_MARGIN,
  SCENE_FIXTURE_CLEARANCE,
  SCENE_WALL_PRESENTATION,
  SCENE_WALL_RENDER_STYLE,
  SCENE_WIDTH,
  SCENE_ZONE_STYLE,
  SCENE_ZONE_RENDER_STYLE,
  TABLE_STATUS_META,
  type SceneTable,
} from "../components/restaurant-scene/scene-layout.ts";

const table = (overrides: Partial<{ posX: number; posY: number; width: number; height: number; rotation: number }> = {}) => ({
  posX: 20,
  posY: 20,
  width: 80,
  height: 60,
  rotation: 0,
  ...overrides,
});

test("rotated table extents include all four visual corners", () => {
  const extent = getTableExtent(table({ posX: 100, posY: 200, width: 100, height: 40, rotation: 90 }));
  assert.equal(extent.minX, 130);
  assert.equal(extent.maxX, 170);
  assert.equal(extent.minY, 170);
  assert.equal(extent.maxY, 270);
});

test("fit transform contains negative and widely separated tables", () => {
  const tables = [table({ posX: -240, posY: -80, width: 120, height: 60, rotation: 20 }), table({ posX: 980, posY: 640, width: 100, height: 160, rotation: -35 })];
  const extent = getLayoutExtent(tables, 28);
  const fit = getFitTransform(tables, { width: 800, height: 400 });
  for (const value of [extent.minX, extent.maxX]) {
    const screenX = 400 + (value - fit.centerX) * fit.scale;
    assert.ok(screenX >= 0 && screenX <= 800);
  }
  for (const value of [extent.minY, extent.maxY]) {
    const screenY = 200 + (value - fit.centerY) * fit.scale;
    assert.ok(screenY >= 0 && screenY <= 400);
  }
});

test("3D and stored coordinates round-trip without losing negative positions", () => {
  const source = { ...table({ posX: -60, posY: 420, width: 90, height: 70 }), id: "table-1" } as unknown as RestaurantTable;
  const bounds = getLayoutBounds([source]);
  const scene = toSceneTables([source], bounds)[0];
  const restored = worldToLayoutPosition({ x: scene.sceneX, z: scene.sceneZ }, source, bounds, false);
  assert.ok(Math.abs(restored.posX - source.posX) < 0.000001);
  assert.ok(Math.abs(restored.posY - source.posY) < 0.000001);
});

test("viewport transforms round-trip at a zoom level and pan offset", () => {
  const tables = [table({ posX: -120, posY: 40 }), table({ posX: 840, posY: 530 })];
  const viewport = { width: 720, height: 360 };
  const fit = getFitTransform(tables, viewport);
  const original = { x: 240, y: 310 };
  const rendered = layoutToViewport(original, viewport, fit, 1.75, { x: 56, y: -31 });
  const restored = viewportToLayout(rendered, viewport, fit, 1.75, { x: 56, y: -31 });
  assert.ok(Math.abs(restored.x - original.x) < 0.000001);
  assert.ok(Math.abs(restored.y - original.y) < 0.000001);
});

test("editing bounds retain negative positions and clamp only beyond the expanded floor", () => {
  const source = table({ posX: -50, posY: -30 });
  const bounds = getLayoutBounds([source]);
  const unchanged = clampLayoutPosition(source, { posX: -50, posY: -30 }, bounds, false);
  assert.deepEqual(unchanged, { posX: -50, posY: -30 });
  const clamped = clampLayoutPosition(source, { posX: -10000, posY: 10000 }, bounds, false);
  assert.equal(clamped.posX, bounds.minX);
  assert.equal(clamped.posY, bounds.maxY - source.height);
});

test("architectural walls preserve endpoints and cut valid door and window gaps", () => {
  const document: FloorLayoutDocumentDto = {
    schemaVersion: 1,
    canvas: { minX: -100, minY: -100, width: 800, height: 600, gridSize: 20 },
    calibration: { status: "UNSET", logicalUnitsPerMetre: null, source: "LEGACY_UNVERIFIED", measuredAt: null },
    objects: [
      { id: "wall_1", kind: "WALL", start: { x: -40, y: 20 }, end: { x: 160, y: 120 }, thickness: 12, height: 260, material: "PAINT" },
      { id: "door_1", kind: "OPENING", openingType: "DOOR", wallId: "wall_1", offset: 20, width: 40, swing: "LEFT" },
      { id: "window_1", kind: "OPENING", openingType: "WINDOW", wallId: "wall_1", offset: 100, width: 30, swing: "NONE" },
      { id: "missing_wall", kind: "OPENING", openingType: "WINDOW", wallId: "unknown", offset: 0, width: 10, swing: "NONE" },
    ],
  };
  const bounds = { minX: -100, minY: -100, maxX: 700, maxY: 500, width: 800, height: 600 };
  assert.deepEqual(toSceneArchitecture(undefined, bounds), []);
  const [wall] = toSceneArchitecture(document, bounds);
  assert.equal(wall.openings.length, 2);
  assert.equal(wall.segments.length, 3);
  assert.ok(wall.sceneStartX < 0);
  assert.ok(wall.sceneStartZ < 0);
  assert.ok(wall.rotation < 0);
  const architectureBounds = getLayoutBounds([], document);
  assert.ok(architectureBounds.minX <= -140);
  assert.ok(architectureBounds.maxY >= 220);
});

test("scene camera frames the normalized room from an elevated three-quarter view", () => {
  const camera = getSceneCameraFrame();
  assert.ok(camera.position[1] > camera.position[0]);
  assert.ok(Math.abs(camera.position[1] / (camera.position[0] / 0.72) - SCENE_CAMERA_ELEVATION) < 0.000001);
  assert.ok(camera.position[2] > 0);
  assert.deepEqual(camera.target, [0, 0, 0]);
  assert.ok(camera.maxDistance > camera.minDistance);
});

test("camera framing includes rendered chair clearance and remains stable for operational-only updates", () => {
  const sceneTable = { sceneX: 0, sceneZ: 0, sceneWidth: 2, sceneDepth: 1, rotation: 0 } as SceneTable;
  const footprint = getSceneContentBounds([sceneTable], [], []);
  const firstFrame = getSceneCameraFrame([sceneTable], [], [], [], 1.5);
  const operationalUpdate = getSceneCameraFrame([{ ...sceneTable, status: "OCCUPIED" }], [], [], [], 1.5);
  const movedLayout = getSceneCameraFrame([{ ...sceneTable, sceneX: 1.5 }], [], [], [], 1.5);

  assert.equal(footprint.width, sceneTable.sceneWidth + SCENE_TABLE_VISUAL_MARGIN * 2);
  assert.equal(footprint.depth, sceneTable.sceneDepth + SCENE_TABLE_VISUAL_MARGIN * 2);
  assert.equal(getSceneCameraFrameKey(firstFrame), getSceneCameraFrameKey(operationalUpdate));
  assert.notEqual(getSceneCameraFrameKey(firstFrame), getSceneCameraFrameKey(movedLayout));
});

test("near camera-facing walls fade continuously while distant room edges remain defined", () => {
  const wall = { sceneStartX: 0, sceneStartZ: 0, sceneLength: 6, rotation: 0 };
  const foreground = getSceneWallOpacity(wall, { x: 3, z: 2 });
  const midpoint = getSceneWallOpacity(wall, { x: 3, z: 7.75 });
  const distant = getSceneWallOpacity(wall, { x: 3, z: 15 });
  const edgeOn = getSceneWallOpacity(wall, { x: 5, z: 0 });
  const foregroundRelativeToTarget = getSceneWallOpacity(wall, { x: 3, z: -9 }, { x: 3, z: 8 });
  const backgroundRelativeToTarget = getSceneWallOpacity(wall, { x: 3, z: -9 }, { x: 3, z: -2 });

  assert.ok(foreground < midpoint);
  assert.ok(midpoint < distant);
  assert.equal(distant, SCENE_WALL_PRESENTATION.maxOpacity);
  assert.equal(edgeOn, SCENE_WALL_PRESENTATION.maxOpacity);
  assert.ok(foreground >= SCENE_WALL_PRESENTATION.minOpacity);
  assert.ok(foregroundRelativeToTarget < backgroundRelativeToTarget);
  assert.equal(SCENE_FLOOR_RENDER_STYLE.surface, "#091814");
  assert.notEqual(SCENE_FLOOR_RENDER_STYLE.gridPrimary, SCENE_FLOOR_RENDER_STYLE.gridSecondary);
});

test("camera and floor frame follow the authored footprint and current viewport aspect", () => {
  const sceneTable = { sceneX: 0, sceneZ: 0, sceneWidth: 10, sceneDepth: 2, rotation: 0 } as SceneTable;
  const wide = getSceneCameraFrame([sceneTable], [], [], [], 1.8);
  const narrow = getSceneCameraFrame([sceneTable], [], [], [], 0.8);
  const floor = getSceneFloorFrame([sceneTable]);

  assert.ok(wide.maxDistance < narrow.maxDistance);
  assert.equal(floor.centerX, sceneTable.sceneX);
  assert.equal(floor.centerZ, sceneTable.sceneZ);
  assert.ok(floor.width > sceneTable.sceneWidth);
  assert.ok(floor.depth > sceneTable.sceneDepth);
});

test("camera frustum fits wide and narrow authored footprints without using floor margin", () => {
  const wideTable = { sceneX: 0, sceneZ: 0, sceneWidth: 10, sceneDepth: 2, rotation: 0 } as SceneTable;
  const narrowTable = { sceneX: 0, sceneZ: 0, sceneWidth: 2, sceneDepth: 7, rotation: 0 } as SceneTable;
  const wideFootprint = getSceneContentBounds([wideTable], [], []);
  const narrowFootprint = getSceneContentBounds([narrowTable], [], []);
  const wideCoverage = getSceneCameraFrustumCoverage(getSceneCameraFrame([wideTable], [], [], [], 1.8), wideFootprint, 1.8);
  const narrowCoverage = getSceneCameraFrustumCoverage(getSceneCameraFrame([narrowTable], [], [], [], 0.8), narrowFootprint, 0.8);

  assert.equal(SCENE_CAMERA_FOV_DEGREES, 38);
  assert.ok(wideCoverage.fits);
  assert.ok(narrowCoverage.fits);
  assert.ok(Math.max(wideCoverage.horizontal, wideCoverage.vertical) > 0.5);
  assert.ok(Math.max(narrowCoverage.horizontal, narrowCoverage.vertical) > 0.5);
});

test("table label metrics remain readable while fitting their tabletop", () => {
  const metrics = getSceneTableLabelMetrics({ sceneWidth: 1.2, sceneDepth: 0.8 }, "Table 3");
  const longerLabel = getSceneTableLabelMetrics({ sceneWidth: 1.2, sceneDepth: 0.8 }, "Table 123");
  assert.ok(metrics.fontSize >= 0.15 && metrics.fontSize <= 0.27);
  assert.ok(metrics.backgroundWidth <= 1.2 * 0.9);
  assert.ok(metrics.backgroundHeight > metrics.fontSize);
  assert.ok(longerLabel.fontSize <= metrics.fontSize);
  assert.equal(metrics.height, 0.34);
});

test("3D table presentation uses the saved number and existing status semantics", () => {
  const available = getSceneTablePresentation({ number: "12", status: "AVAILABLE" });
  const occupied = getSceneTablePresentation({ number: "13", status: "OCCUPIED" });
  const reserved = getSceneTablePresentation({ number: "14", status: "RESERVED" });

  assert.equal(available.label, "Table 12");
  assert.equal(available.statusLabel, "Available");
  assert.equal(available.statusColor, TABLE_STATUS_META.AVAILABLE.color);
  assert.equal(occupied.statusColor, TABLE_STATUS_META.OCCUPIED.color);
  assert.equal(reserved.statusColor, TABLE_STATUS_META.RESERVED.color);
  assert.notEqual(available.statusColor, occupied.statusColor);
});

test("operational status summary counts only supported table statuses and keeps unexpected records visible in total", () => {
  const tables = [
    { status: "AVAILABLE" },
    { status: "OCCUPIED" },
    { status: "RESERVED" },
    { status: "CLEANING" },
    { status: "UNKNOWN" },
  ] as unknown as Array<Pick<RestaurantTable, "status">>;

  assert.deepEqual(getSceneTableStatusSummary(tables), { total: 5, available: 1, occupied: 1, reserved: 1 });
  assert.deepEqual(getSceneTableStatusSummary([]), { total: 0, available: 0, occupied: 0, reserved: 0 });
});

test("selection survives a view swap and is cleared for a table removed by refresh", () => {
  const initial = [{ id: "table-1" }, { id: "table-3" }];

  assert.equal(getSceneSelectedTableId("table-3", initial), "table-3");
  assert.equal(getSceneSelectedTableId("table-3", [{ id: "table-1" }]), null);
  assert.equal(getSceneSelectedTableId(null, initial), null);
});

test("status filters match only their operational category and total leaves every table normal", () => {
  assert.equal(getSceneTableStatusFilterMatch("AVAILABLE", "ALL"), true);
  assert.equal(getSceneTableStatusFilterMatch("AVAILABLE", "AVAILABLE"), true);
  assert.equal(getSceneTableStatusFilterMatch("OCCUPIED", "AVAILABLE"), false);
  assert.equal(getSceneTableStatusFilterMatch("RESERVED", "RESERVED"), true);
  assert.equal(getSceneTableStatusFilterMatch("CLEANING", "RESERVED"), false);
});

test("status filter presentation preserves selected non-matching tables and responds to operational updates", () => {
  assert.deepEqual(getSceneTableFilterPresentation("OCCUPIED", "AVAILABLE", false), { matches: false, deEmphasized: true });
  assert.deepEqual(getSceneTableFilterPresentation("OCCUPIED", "AVAILABLE", true), { matches: false, deEmphasized: false });
  assert.deepEqual(getSceneTableFilterPresentation("AVAILABLE", "AVAILABLE", false), { matches: true, deEmphasized: false });
  assert.deepEqual(getSceneTableFilterPresentation("UNKNOWN" as RestaurantTable["status"], "OCCUPIED", false), { matches: false, deEmphasized: true });
  assert.deepEqual(getSceneTableFilterPresentation("OCCUPIED", "OCCUPIED", false), { matches: true, deEmphasized: false });
});

test("chair positions use the saved capacity without changing the table footprint", () => {
  const chairs = getSceneChairPositions(1.8, 1.2, 6);
  const cappedChairs = getSceneChairPositions(1.8, 1.2, 20);
  const fallbackChairs = getSceneChairPositions(1.8, 1.2, Number.NaN);

  assert.equal(chairs.length, 6);
  assert.equal(cappedChairs.length, 8);
  assert.equal(fallbackChairs.length, 4);
  for (const chair of chairs) {
    assert.ok(Math.abs(chair.x) > 0.9 || Math.abs(chair.z) > 0.6);
    assert.ok(Number.isFinite(chair.rotation));
  }
  assert.equal(SCENE_FURNITURE_STYLE.tabletop, "#fbfaf5");
  assert.equal(SCENE_FURNITURE_STYLE.tableBase, "#234a42");
});

test("scene presentation tokens distinguish counter variants and floor layers without changing geometry", () => {
  const kitchen = getSceneCounterRenderStyle("KITCHEN_COUNTER");
  const service = getSceneCounterRenderStyle("SERVICE_COUNTER");

  assert.equal(kitchen, SCENE_COUNTER_RENDER_STYLE.KITCHEN_COUNTER);
  assert.equal(service, SCENE_COUNTER_RENDER_STYLE.SERVICE_COUNTER);
  assert.equal(getSceneCounterRenderStyle("UNKNOWN"), service);
  assert.notEqual(kitchen.cabinet, service.cabinet);
  assert.notEqual(kitchen.worktop, service.worktop);
  assert.notEqual(SCENE_WALL_RENDER_STYLE.surface, SCENE_WALL_RENDER_STYLE.cap);
  assert.notEqual(SCENE_FLOOR_RENDER_STYLE.surface, SCENE_FLOOR_RENDER_STYLE.inlay);
  assert.notEqual(SCENE_FLOOR_RENDER_STYLE.gridPrimary, SCENE_FLOOR_RENDER_STYLE.gridSecondary);
  assert.ok(SCENE_FLOOR_RENDER_STYLE.gridOpacity > 0 && SCENE_FLOOR_RENDER_STYLE.gridOpacity < 1);
  assert.ok(SCENE_LIGHTING.ambient.intensity > 1);
  assert.ok(SCENE_LIGHTING.hemisphere.intensity > 0);
  assert.equal(SCENE_LIGHTING.key.position.length, 3);
  assert.equal(SCENE_LIGHTING.fill.position.length, 3);
});

test("procedural fixtures are deterministic, zone-contained, and leave saved scene inputs untouched", () => {
  const kitchen = { id: "zone_kitchen", zoneType: "KITCHEN" as const, label: "Kitchen", vertices: [{ x: -2, z: -1.6 }, { x: 2, z: -1.6 }, { x: 2, z: 1.6 }, { x: -2, z: 1.6 }], centerX: 0, centerZ: 0 };
  const service = { id: "zone_service", zoneType: "SERVICE" as const, label: "Service", vertices: [{ x: 2.3, z: -1.2 }, { x: 4.2, z: -1.2 }, { x: 4.2, z: 1.2 }, { x: 2.3, z: 1.2 }], centerX: 3.25, centerZ: 0 };
  const zones = [kitchen, service];
  const before = structuredClone(zones);
  const first = getSceneFixtures([], [], [], zones);
  const second = getSceneFixtures([], [], [], zones);

  assert.deepEqual(first, second);
  assert.ok(first.some((fixture) => fixture.zoneId === kitchen.id));
  assert.ok(first.some((fixture) => fixture.kind === "SERVICE_SHELF"));
  assert.ok(first.filter((fixture) => fixture.zoneId === kitchen.id).length <= 2);
  assert.deepEqual(zones, before);
  assert.ok(SCENE_FIXTURE_CLEARANCE > 0);
});

test("procedural fixtures reject crowded, narrow, irregular, and absent fixture geometry", () => {
  const kitchen = { id: "zone_kitchen", zoneType: "KITCHEN" as const, label: "Kitchen", vertices: [{ x: -2, z: -1.6 }, { x: 2, z: -1.6 }, { x: 2, z: 1.6 }, { x: -2, z: 1.6 }], centerX: 0, centerZ: 0 };
  const crowdedTable = { sceneX: 0, sceneZ: 0, sceneWidth: 4, sceneDepth: 3.2, rotation: 0 } as SceneTable;
  const narrow = { id: "zone_narrow", zoneType: "KITCHEN" as const, label: "Narrow", vertices: [{ x: 0, z: 0 }, { x: 0.5, z: 0 }, { x: 0.45, z: 2 }, { x: 0, z: 2 }], centerX: 0.24, centerZ: 1 };
  const irregular = { id: "zone_irregular", zoneType: "KITCHEN" as const, label: "Irregular", vertices: [{ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 0.35 }, { x: 0.45, z: 0.35 }, { x: 0.45, z: 2 }, { x: 0, z: 2 }], centerX: 0.22, centerZ: 0.96 };

  assert.deepEqual(getSceneFixtures([crowdedTable], [], [], [kitchen]), []);
  assert.deepEqual(getSceneFixtures([], [], [], [narrow]), []);
  assert.deepEqual(getSceneFixtures([], [], [], [irregular]), []);
  assert.deepEqual(getSceneFixtures([], [], [], []), []);
});

test("service terminal details remain anchored to saved service counters", () => {
  const counter = { id: "counter_service", fixtureType: "SERVICE_COUNTER", sceneX: 1.2, sceneZ: -0.4, width: 1.4, depth: 0.48, rotation: Math.PI / 4, height: 0.72 };
  const [terminal] = getSceneFixtures([], [], [counter], []);

  assert.equal(terminal.kind, "SERVICE_TERMINAL");
  assert.equal(terminal.anchorId, counter.id);
  assert.equal(terminal.elevation, counter.height);
  assert.ok(Number.isFinite(terminal.sceneX) && Number.isFinite(terminal.sceneZ));
});

test("scene camera centers and frames the complete wall, table, and counter footprint", () => {
  const source = { ...table({ posX: 60, posY: 80, width: 100, height: 60, rotation: 30 }), id: "table_camera" } as unknown as RestaurantTable;
  const document: FloorLayoutDocumentDto = {
    schemaVersion: 1,
    canvas: { minX: 0, minY: 0, width: 600, height: 320, gridSize: 20 },
    calibration: { status: "UNSET", logicalUnitsPerMetre: null, source: "LEGACY_UNVERIFIED", measuredAt: null },
    objects: [
      { id: "wall_camera", kind: "WALL", start: { x: -80, y: -40 }, end: { x: 480, y: 260 }, thickness: 16, height: 240, material: "PAINT" },
      { id: "counter_camera", kind: "COUNTER", fixtureType: "SERVICE_COUNTER", label: "Pass", transform: { x: 520, y: 250, rotation: 35 }, dimensions: { width: 120, height: 50 } },
    ],
  };
  const bounds = getLayoutBounds([source], document);
  const tables = toSceneTables([source], bounds);
  const architecture = toSceneArchitecture(document, bounds);
  const counters = toSceneCounters(document, bounds);
  const footprint = getSceneContentBounds(tables, architecture, counters);
  const camera = getSceneCameraFrame(tables, architecture, counters);

  assert.ok(SCENE_CAMERA_CONTENT_COVERAGE >= 0.7 && SCENE_CAMERA_CONTENT_COVERAGE <= 0.8);
  assert.ok(footprint.minX <= architecture[0].sceneStartX);
  assert.ok(footprint.maxX >= counters[0].sceneX);
  assert.deepEqual(camera.target, [footprint.centerX, 0, footprint.centerZ]);
  assert.ok(camera.position[0] > camera.target[0]);
  assert.ok(camera.position[1] > 0);
  assert.ok(camera.position[2] > camera.target[2]);
  assert.ok(camera.minDistance < camera.maxDistance);
});

test("counters preserve logical transform, dimensions, rotation, and fallback safely", () => {
  const document = { schemaVersion: 1 as const, canvas: { minX: 0, minY: 0, width: 600, height: 320, gridSize: 20 as const }, calibration: { status: "UNSET" as const, logicalUnitsPerMetre: null, source: "LEGACY_UNVERIFIED" as const, measuredAt: null }, objects: [{ id: "counter_scene", kind: "COUNTER" as const, fixtureType: "KITCHEN_COUNTER", transform: { x: 120, y: 80, rotation: 30 }, dimensions: { width: 100, height: 40 } }] };
  const bounds = getLayoutBounds([], document);
  const [counter] = toSceneCounters(document, bounds);
  assert.equal(counter.fixtureType, "KITCHEN_COUNTER");
  assert.ok(Math.abs(counter.sceneX - (((120 - bounds.minX) / bounds.width - 0.5) * 12)) < 0.000001);
  assert.ok(Math.abs(counter.sceneZ - (((80 - bounds.minY) / bounds.height - 0.5) * 8)) < 0.000001);
  assert.ok(Math.abs(counter.width - (100 / bounds.width) * 12) < 0.000001);
  assert.ok(Math.abs(counter.depth - (40 / bounds.height) * 8) < 0.000001);
  assert.ok(Math.abs(counter.rotation + Math.PI / 6) < 0.000001);
  const footprint = getSceneContentBounds([], [], [counter]);
  assert.equal(footprint.centerX, counter.sceneX);
  assert.equal(footprint.centerZ, counter.sceneZ);
  assert.ok(footprint.width > counter.width);
  assert.ok(footprint.depth > counter.depth);
  assert.deepEqual(toSceneCounters(undefined, bounds), []);
});

test("zones preserve polygon vertices, support every category, and extend scene framing", () => {
  const categories = ["KITCHEN", "SERVICE", "DINING", "BAR", "WAITING", "STORAGE"] as const;
  const document: FloorLayoutDocumentDto = {
    schemaVersion: 1,
    canvas: { minX: 0, minY: 0, width: 600, height: 320, gridSize: 20 },
    calibration: { status: "UNSET", logicalUnitsPerMetre: null, source: "LEGACY_UNVERIFIED", measuredAt: null },
    objects: categories.map((zoneType, index) => ({
      id: `zone_${zoneType.toLowerCase()}`,
      kind: "ZONE" as const,
      zoneType,
      label: `${zoneType} zone`,
      polygon: index === 0
        ? [{ x: -180, y: -60 }, { x: -60, y: -60 }, { x: -90, y: 10 }, { x: -180, y: 50 }, { x: -230, y: 0 }]
        : [{ x: index * 80, y: 20 }, { x: index * 80 + 50, y: 20 }, { x: index * 80 + 50, y: 70 }, { x: index * 80, y: 70 }],
    })),
  };
  const bounds = getLayoutBounds([], document);
  const zones = toSceneZones(document, bounds);
  const kitchen = zones.find((zone) => zone.zoneType === "KITCHEN");
  const footprint = getSceneContentBounds([], [], [], zones);
  const camera = getSceneCameraFrame([], [], [], zones);

  assert.equal(zones.length, categories.length);
  assert.deepEqual(zones.map((zone) => zone.zoneType), categories);
  assert.equal(kitchen?.vertices.length, 5);
  assert.ok(Math.abs((kitchen?.vertices[0].x ?? 0) - (((-180 - bounds.minX) / bounds.width - 0.5) * 12)) < 0.000001);
  assert.ok(Math.abs((kitchen?.vertices[0].z ?? 0) - (((-60 - bounds.minY) / bounds.height - 0.5) * 8)) < 0.000001);
  const restoredZoneVertex = { x: ((kitchen!.vertices[0].x / SCENE_WIDTH + 0.5) * bounds.width) + bounds.minX, y: ((kitchen!.vertices[0].z / SCENE_DEPTH + 0.5) * bounds.height) + bounds.minY };
  const zoneViewport = layoutToViewport(restoredZoneVertex, { width: 720, height: 360 }, getFitTransform([], { width: 720, height: 360 }, 28, document), 1.5, { x: 24, y: -12 });
  const sourceViewport = layoutToViewport({ x: -180, y: -60 }, { width: 720, height: 360 }, getFitTransform([], { width: 720, height: 360 }, 28, document), 1.5, { x: 24, y: -12 });
  assert.ok(Math.abs(zoneViewport.x - sourceViewport.x) < 0.000001);
  assert.ok(Math.abs(zoneViewport.y - sourceViewport.y) < 0.000001);
  assert.ok(footprint.minX <= kitchen!.vertices[4].x);
  assert.deepEqual(camera.target, [footprint.centerX, 0, footprint.centerZ]);
  for (const category of categories) assert.ok(SCENE_ZONE_STYLE[category].fill.startsWith("#"));
});

test("malformed zone polygons are skipped without affecting valid zones", () => {
  const document = {
    schemaVersion: 1 as const,
    canvas: { minX: 0, minY: 0, width: 600, height: 320, gridSize: 20 as const },
    calibration: { status: "UNSET" as const, logicalUnitsPerMetre: null, source: "LEGACY_UNVERIFIED" as const, measuredAt: null },
    objects: [
      { id: "zone_valid", kind: "ZONE" as const, zoneType: "SERVICE" as const, label: "Valid", polygon: [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 40, y: 50 }] },
      { id: "zone_degenerate", kind: "ZONE" as const, zoneType: "STORAGE" as const, label: "Degenerate", polygon: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 40, y: 0 }] },
      { id: "zone_self_intersecting", kind: "ZONE" as const, zoneType: "BAR" as const, label: "Crossed", polygon: [{ x: 0, y: 30 }, { x: 20, y: -30 }, { x: -30, y: 10 }, { x: 30, y: 10 }, { x: -20, y: -30 }] },
    ],
  } as unknown as FloorLayoutDocumentDto;
  const zones = toSceneZones(document, getLayoutBounds([], document));
  assert.deepEqual(zones.map((zone) => zone.id), ["zone_valid"]);
  assert.deepEqual(toSceneZones(undefined, getLayoutBounds([])), []);
});

test("zone label anchors stay inside concave polygons and metrics remain bounded", () => {
  const concave = [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 1 }, { x: 1, z: 1 }, { x: 1, z: 4 }, { x: 0, z: 4 }];
  const anchor = getSceneZoneLabelPosition(concave, { x: 1.35, z: 1.35 });
  const metrics = getSceneZoneLabelMetrics(concave);

  assert.ok(anchor.x >= 0 && anchor.x <= 4 && anchor.z >= 0 && anchor.z <= 4);
  assert.ok(anchor.x <= 1 || anchor.z <= 1);
  assert.ok(metrics.fontSize >= 0.165 && metrics.fontSize <= 0.23);
  assert.ok(metrics.maxWidth >= 0.58);
  assert.equal(SCENE_ZONE_RENDER_STYLE.KITCHEN.fillOpacity, 0.34);
  assert.notEqual(SCENE_ZONE_RENDER_STYLE.KITCHEN.fill, SCENE_ZONE_RENDER_STYLE.BAR.fill);
});
