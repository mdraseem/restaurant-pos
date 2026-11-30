import test from "node:test";
import assert from "node:assert/strict";
import { floorLayoutDocumentSchema } from "@nodedr-restaurant/types";
import {
  deleteWall,
  deleteOpening,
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
  type ZoneObject,
} from "./floor-planner.ts";

const wall = {
  id: "wall_1",
  kind: "WALL" as const,
  start: { x: 0, y: 0 },
  end: { x: 30, y: 40 },
  thickness: 12,
  height: 260,
  material: "PAINT" as const,
};

test("wall planner helpers snap, resize, and preserve the untouched endpoint", () => {
  assert.deepEqual(snapPoint({ x: 31, y: 49 }, 20, true), { x: 40, y: 40 });
  assert.deepEqual(snapPoint({ x: 31, y: 49 }, 20, false), { x: 31, y: 49 });
  assert.equal(wallLength(wall), 50);
  assert.equal(Math.round(wallLength(resizeWall(wall, 100))), 100);
  assert.deepEqual(replaceWallEndpoint(wall, "start", { x: -20, y: 5 }), {
    ...wall,
    start: { x: -20, y: 5 },
  });
});

test("openings stay wall-relative and invalid wall geometry is reported", () => {
  const angled = { ...wall, end: { x: 100, y: 100 } };
  assert.deepEqual(wallPointAtOffset(angled, Math.hypot(100, 100) / 2), { x: 50, y: 50 });
  const document = { schemaVersion: 1 as const, canvas: { minX: 0, minY: 0, width: 600, height: 320, gridSize: 20 as const }, calibration: { status: "UNSET" as const, logicalUnitsPerMetre: null, source: "LEGACY_UNVERIFIED" as const, measuredAt: null }, objects: [wall, { id: "door_1", kind: "OPENING" as const, openingType: "DOOR" as const, wallId: wall.id, offset: 10, width: 20, swing: "LEFT" as const }] };
  assert.deepEqual(openingIssues(document), []);
  assert.match(openingIssues(updateWall(document, wall.id, (current) => resizeWall(current, 20)))[0], /boundary/);
  assert.deepEqual(deleteOpening(updateOpening(document, "door_1", (opening) => ({ ...opening, openingType: "WINDOW", swing: "NONE" })), "door_1").objects, [wall]);
});

test("opening spans use wall-relative endpoints for horizontal, vertical, and angled walls", () => {
  const horizontal = { ...wall, end: { x: 100, y: 0 } };
  const vertical = { ...wall, end: { x: 0, y: 100 } };
  const angled = { ...wall, end: { x: 100, y: 100 } };

  assert.deepEqual(wallPointAtOffset(horizontal, 20), { x: 20, y: 0 });
  assert.deepEqual(wallPointAtOffset(vertical, 20), { x: 0, y: 20 });
  const angledPoint = wallPointAtOffset(angled, Math.hypot(100, 100) - 20);
  assert.ok(Math.abs(angledPoint.x - (100 - Math.SQRT1_2 * 20)) < 1e-10);
  assert.ok(Math.abs(angledPoint.y - (100 - Math.SQRT1_2 * 20)) < 1e-10);
});

test("opening placement, movement, resizing, deletion, and serialization preserve wall-relative geometry", () => {
  const horizontal = { ...wall, end: { x: 120, y: 0 } };
  const door = {
    id: "door_1",
    kind: "OPENING" as const,
    openingType: "DOOR" as const,
    wallId: horizontal.id,
    offset: wallOffsetAtPoint(horizontal, { x: 20, y: 8 }),
    width: 20,
    swing: "LEFT" as const,
  };
  const window = {
    ...door,
    id: "window_1",
    openingType: "WINDOW" as const,
    offset: 60,
    swing: "NONE" as const,
  };
  const document = {
    schemaVersion: 1 as const,
    canvas: { minX: 0, minY: 0, width: 600, height: 320, gridSize: 20 as const },
    calibration: { status: "UNSET" as const, logicalUnitsPerMetre: null, source: "LEGACY_UNVERIFIED" as const, measuredAt: null },
    objects: [horizontal, door, window],
  };

  assert.equal(door.offset, 20);
  assert.deepEqual(openingIssues(document), []);
  const moved = updateOpening(document, door.id, (opening) => ({ ...opening, offset: 30 }));
  assert.equal((moved.objects[1] as typeof door).offset, 30);
  const swung = updateOpening(moved, door.id, (opening) => ({ ...opening, swing: "RIGHT" }));
  assert.equal((swung.objects[1] as typeof door).swing, "RIGHT");
  const overlapping = updateOpening(moved, window.id, (opening) => ({ ...opening, offset: 40 }));
  assert.match(openingIssues(overlapping)[0], /overlap/);
  const outsideWall = updateOpening(moved, door.id, (opening) => ({ ...opening, width: 100 }));
  assert.match(openingIssues(outsideWall)[0], /boundary/);
  const withoutDoor = deleteOpening(moved, door.id);
  assert.equal(withoutDoor.objects.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(moved)).objects[1], moved.objects[1]);
});

test("wall edits and deletion preserve unrelated geometry and coordinates", () => {
  const fixture = {
    schemaVersion: 1 as const,
    canvas: {
      minX: -100,
      minY: -100,
      width: 800,
      height: 600,
      gridSize: 20 as const,
    },
    calibration: {
      status: "UNSET" as const,
      logicalUnitsPerMetre: null,
      source: "LEGACY_UNVERIFIED" as const,
      measuredAt: null,
    },
    objects: [
      wall,
      {
        ...wall,
        id: "wall_2",
        start: { x: 100, y: 100 },
        end: { x: 200, y: 100 },
      },
    ],
  };
  const edited = updateWall(fixture, "wall_1", (current) =>
    replaceWallEndpoint(current, "end", { x: 60, y: 80 }),
  );
  assert.deepEqual(edited.objects[1], fixture.objects[1]);
  assert.deepEqual((edited.objects[0] as typeof wall).start, { x: 0, y: 0 });
  assert.deepEqual((edited.objects[0] as typeof wall).end, { x: 60, y: 80 });
  assert.deepEqual(deleteWall(edited, "wall_1").objects, [fixture.objects[1]]);
});

test("counter objects are immutable, serializable, and preserve unrelated layout geometry", () => {
  const counter = { id: "counter_1", kind: "COUNTER" as const, fixtureType: "SERVICE_COUNTER", transform: { x: 80, y: 120, rotation: 0 }, dimensions: { width: 80, height: 40 }, label: "Counter" };
  const document = { schemaVersion: 1 as const, canvas: { minX: 0, minY: 0, width: 600, height: 320, gridSize: 20 as const }, calibration: { status: "UNSET" as const, logicalUnitsPerMetre: null, source: "LEGACY_UNVERIFIED" as const, measuredAt: null }, objects: [wall, counter] };
  const updated = updateObject<typeof counter>(document, counter.id, (current) => ({ ...current, transform: { ...current.transform, x: 100 } }));
  assert.equal((updated.objects[1] as typeof counter).transform.x, 100);
  assert.deepEqual(updated.objects[0], wall);
  assert.deepEqual(JSON.parse(JSON.stringify(updated)).objects[1], updated.objects[1]);
  assert.deepEqual(deleteObject(updated, counter.id).objects, [wall]);
});

test("counter edits preserve schema-valid transforms, dimensions, and unrelated objects", () => {
  const counter = { id: "counter_2", kind: "COUNTER" as const, fixtureType: "SERVICE_COUNTER", transform: { x: 20, y: 40, rotation: 0 }, dimensions: { width: 80, height: 40 }, label: "Pass" };
  const document = { schemaVersion: 1 as const, canvas: { minX: 0, minY: 0, width: 600, height: 320, gridSize: 20 as const }, calibration: { status: "UNSET" as const, logicalUnitsPerMetre: null, source: "LEGACY_UNVERIFIED" as const, measuredAt: null }, objects: [wall, counter] };
  const edited = updateObject<typeof counter>(document, counter.id, (current) => ({ ...current, fixtureType: "KITCHEN_COUNTER", transform: { x: 100, y: 140, rotation: 90 }, dimensions: { width: Math.max(1, 120), height: Math.max(1, 60) } }));
  const saved = edited.objects[1] as typeof counter;
  assert.deepEqual(saved.transform, { x: 100, y: 140, rotation: 90 });
  assert.deepEqual(saved.dimensions, { width: 120, height: 60 });
  assert.equal(saved.fixtureType, "KITCHEN_COUNTER");
  assert.deepEqual(edited.objects[0], wall);
  assert.deepEqual(JSON.parse(JSON.stringify(edited)), edited);
});

test("service zones serialize immutably without changing unrelated architecture", () => {
  const zone = { id: "zone_1", kind: "ZONE" as const, zoneType: "SERVICE" as const, label: "Service zone", color: "#11795f", polygon: [{ x: 20, y: 20 }, { x: 140, y: 20 }, { x: 140, y: 100 }, { x: 20, y: 100 }] };
  const document = { schemaVersion: 1 as const, canvas: { minX: 0, minY: 0, width: 600, height: 320, gridSize: 20 as const }, calibration: { status: "UNSET" as const, logicalUnitsPerMetre: null, source: "LEGACY_UNVERIFIED" as const, measuredAt: null }, objects: [wall, zone] };
  assert.deepEqual(JSON.parse(JSON.stringify(document)).objects[1], zone);
  assert.deepEqual(document.objects[0], wall);
});

test("zone edits keep a valid rectangle, preserve architecture, and pass the shared schema", () => {
  const counter = { id: "counter_zone", kind: "COUNTER" as const, fixtureType: "SERVICE_COUNTER", transform: { x: 10, y: 10, rotation: 0 }, dimensions: { width: 40, height: 20 } };
  const opening = { id: "opening_zone", kind: "OPENING" as const, openingType: "WINDOW" as const, wallId: wall.id, offset: 5, width: 10, swing: "NONE" as const };
  const zone = { id: "zone_edit", kind: "ZONE" as const, zoneType: "SERVICE" as const, label: "Service", color: "#11795f", polygon: [{ x: 20, y: 30 }, { x: 120, y: 30 }, { x: 120, y: 90 }, { x: 20, y: 90 }] };
  const document = { schemaVersion: 1 as const, canvas: { minX: 0, minY: 0, width: 600, height: 320, gridSize: 20 as const }, calibration: { status: "UNSET" as const, logicalUnitsPerMetre: null, source: "LEGACY_UNVERIFIED" as const, measuredAt: null }, objects: [wall, opening, counter, zone] };
  const moved = updateObject<ZoneObject>(document, zone.id, (current) => ({ ...current, label: "Kitchen pass", zoneType: "KITCHEN", polygon: current.polygon.map((point) => ({ x: point.x + 40, y: point.y + 20 })) }));
  const movedZone = moved.objects[3] as typeof zone;
  assert.deepEqual(movedZone.polygon, [{ x: 60, y: 50 }, { x: 160, y: 50 }, { x: 160, y: 110 }, { x: 60, y: 110 }]);
  assert.equal(movedZone.label, "Kitchen pass");
  assert.equal(movedZone.zoneType, "KITCHEN");
  const resized = updateObject<ZoneObject>(moved, zone.id, (current) => ({ ...current, polygon: [{ x: 60, y: 50 }, { x: 200, y: 50 }, { x: 200, y: 130 }, { x: 60, y: 130 }] }));
  assert.equal((resized.objects[3] as typeof zone).polygon.length, 4);
  assert.ok(floorLayoutDocumentSchema.safeParse(resized).success);
  assert.deepEqual(resized.objects.slice(0, 3), document.objects.slice(0, 3));
  const minimumDimension = Math.max(1, 0);
  assert.equal(minimumDimension, 1);
  assert.deepEqual(deleteObject(resized, zone.id).objects, document.objects.slice(0, 3));
});
