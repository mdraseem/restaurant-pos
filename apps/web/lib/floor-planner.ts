import type { FloorLayoutDocumentDto } from "@nodedr-restaurant/types";

export type LayoutPoint = { x: number; y: number };
export type WallObject = Extract<
  FloorLayoutDocumentDto["objects"][number],
  { kind: "WALL" }
>;
export type OpeningObject = Extract<
  FloorLayoutDocumentDto["objects"][number],
  { kind: "OPENING" }
>;
export type CounterObject = {
  id: string;
  kind: "COUNTER";
  fixtureType: string;
  transform: { x: number; y: number; rotation: number };
  dimensions: { width: number; height: number; depth?: number };
  label?: string;
  style?: { color?: string };
};
export type ZoneObject = Extract<
  FloorLayoutDocumentDto["objects"][number],
  { kind: "ZONE" }
>;
const OPENING_TOLERANCE = 1e-6;

export function snapPoint(
  point: LayoutPoint,
  gridSize: number,
  enabled: boolean,
): LayoutPoint {
  if (!enabled) return point;
  return {
    x: Math.round(point.x / gridSize) * gridSize,
    y: Math.round(point.y / gridSize) * gridSize,
  };
}

export function wallLength(wall: WallObject): number {
  return Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
}

export function replaceWallEndpoint(
  wall: WallObject,
  endpoint: "start" | "end",
  point: LayoutPoint,
): WallObject {
  return { ...wall, [endpoint]: point };
}

export function resizeWall(wall: WallObject, length: number): WallObject {
  const current = wallLength(wall) || 1;
  const ratio = Math.max(1, length) / current;
  return {
    ...wall,
    end: {
      x: wall.start.x + (wall.end.x - wall.start.x) * ratio,
      y: wall.start.y + (wall.end.y - wall.start.y) * ratio,
    },
  };
}

export function updateWall(
  document: FloorLayoutDocumentDto,
  wallId: string,
  update: (wall: WallObject) => WallObject,
): FloorLayoutDocumentDto {
  return {
    ...document,
    objects: document.objects.map((object) =>
      object.id === wallId && object.kind === "WALL" ? update(object) : object,
    ),
  };
}

export function deleteWall(
  document: FloorLayoutDocumentDto,
  wallId: string,
): FloorLayoutDocumentDto {
  return {
    ...document,
    objects: document.objects.filter((object) => object.id !== wallId),
  };
}

export function wallPointAtOffset(wall: WallObject, offset: number): LayoutPoint {
  const length = wallLength(wall) || 1;
  return { x: wall.start.x + ((wall.end.x - wall.start.x) * offset) / length, y: wall.start.y + ((wall.end.y - wall.start.y) * offset) / length };
}

export function wallOffsetAtPoint(wall: WallObject, point: LayoutPoint): number {
  const deltaX = wall.end.x - wall.start.x;
  const deltaY = wall.end.y - wall.start.y;
  const length = wallLength(wall);
  if (length <= OPENING_TOLERANCE) return 0;
  return ((point.x - wall.start.x) * deltaX + (point.y - wall.start.y) * deltaY) / length;
}

export function openingIssues(document: FloorLayoutDocumentDto): string[] {
  const walls = new Map(document.objects.filter((object): object is WallObject => object.kind === "WALL").map((wall) => [wall.id, wall]));
  const grouped = new Map<string, OpeningObject[]>();
  for (const opening of document.objects.filter((object): object is OpeningObject => object.kind === "OPENING")) {
    const wall = walls.get(opening.wallId);
    if (!wall) return [`${opening.id}: referenced wall is missing`];
    const length = wallLength(wall);
    if (length <= OPENING_TOLERANCE) return [`${opening.id}: wall has zero length`];
    if (opening.width <= OPENING_TOLERANCE) return [`${opening.id}: width must be positive`];
    if (opening.offset < -OPENING_TOLERANCE) return [`${opening.id}: offset cannot be negative`];
    if (opening.offset + opening.width > length + OPENING_TOLERANCE) return [`${opening.id}: extends beyond wall boundary`];
    grouped.set(opening.wallId, [...(grouped.get(opening.wallId) ?? []), opening]);
  }
  return [...grouped.values()].flatMap((openings) => [...openings].sort((a, b) => a.offset - b.offset).slice(1).flatMap((opening, index) => opening.offset < openings[index].offset + openings[index].width - OPENING_TOLERANCE ? [`${opening.id}: overlaps another opening`] : []));
}

export function deleteOpening(document: FloorLayoutDocumentDto, openingId: string): FloorLayoutDocumentDto {
  return { ...document, objects: document.objects.filter((object) => object.id !== openingId) };
}

export function updateOpening(document: FloorLayoutDocumentDto, openingId: string, update: (opening: OpeningObject) => OpeningObject): FloorLayoutDocumentDto {
  return { ...document, objects: document.objects.map((object) => object.id === openingId && object.kind === "OPENING" ? update(object) : object) };
}

export function updateObject<T extends CounterObject | ZoneObject>(document: FloorLayoutDocumentDto, objectId: string, update: (object: T) => T): FloorLayoutDocumentDto {
  return { ...document, objects: document.objects.map((object) => object.id === objectId && (object.kind === "COUNTER" || object.kind === "ZONE") ? update(object as T) : object) };
}

export function deleteObject(document: FloorLayoutDocumentDto, objectId: string): FloorLayoutDocumentDto {
  return { ...document, objects: document.objects.filter((object) => object.id !== objectId) };
}
