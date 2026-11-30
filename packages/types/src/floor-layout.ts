import { z } from "zod";

const finite = z.number().finite();
/** Logical-coordinate tolerance for floating-point wall/opening boundary checks. */
const OPENING_GEOMETRY_TOLERANCE = 1e-6;
const coordinate = z.object({ x: finite, y: finite }).strict();
const objectId = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);

const calibrationSchema = z.object({
  status: z.enum(["UNSET", "CALIBRATED"]),
  logicalUnitsPerMetre: finite.positive().max(1_000_000).nullable(),
  source: z.enum(["LEGACY_UNVERIFIED", "MANUAL_DIMENSION", "REFERENCE_LINE"]),
  measuredAt: z.string().datetime().nullable(),
  reference: z.object({ logicalLength: finite.positive(), physicalMillimetres: finite.positive(), label: z.string().max(120).optional() }).strict().optional(),
}).strict().superRefine((value, ctx) => {
  if (value.status === "CALIBRATED" && value.logicalUnitsPerMetre === null) ctx.addIssue({ code: "custom", message: "A calibrated layout requires logicalUnitsPerMetre" });
});

const wallSchema = z.object({ id: objectId, kind: z.literal("WALL"), start: coordinate, end: coordinate, thickness: finite.positive().max(100_000), height: finite.positive().max(100_000), material: z.enum(["PAINT", "GLASS", "TILE"]) }).strict();
const openingSchema = z.object({ id: objectId, kind: z.literal("OPENING"), openingType: z.enum(["DOOR", "WINDOW", "ENTRANCE"]), wallId: objectId, offset: finite.min(0).max(100_000), width: finite.positive().max(100_000), swing: z.enum(["LEFT", "RIGHT", "SLIDING", "NONE"]) }).strict();
const fixtureSchema = z.object({ id: objectId, kind: z.enum(["COUNTER", "KITCHEN_FIXTURE", "FIXTURE", "DECOR"]), fixtureType: z.string().min(1).max(64), transform: z.object({ x: finite, y: finite, rotation: finite }).strict(), dimensions: z.object({ width: finite.positive().max(100_000), height: finite.positive().max(100_000), depth: finite.positive().max(100_000).optional() }).strict(), label: z.string().max(120).optional(), style: z.object({ color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() }).strict().optional() }).strict();
const zoneSchema = z.object({ id: objectId, kind: z.literal("ZONE"), zoneType: z.enum(["DINING", "KITCHEN", "BAR", "SERVICE", "WAITING", "STORAGE"]), label: z.string().min(1).max(120), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), polygon: z.array(coordinate).min(3).max(100) }).strict();

export const floorLayoutDocumentSchema = z.object({
  schemaVersion: z.literal(1),
  canvas: z.object({ minX: finite.min(-100_000).max(100_000), minY: finite.min(-100_000).max(100_000), width: finite.positive().max(200_000), height: finite.positive().max(200_000), gridSize: z.union([z.literal(1), z.literal(5), z.literal(10), z.literal(20), z.literal(50), z.literal(100)]) }).strict(),
  calibration: calibrationSchema,
  objects: z.array(z.union([wallSchema, openingSchema, fixtureSchema, zoneSchema])).max(750),
}).strict().superRefine((document, ctx) => {
  const ids = new Set<string>();
  const walls = new Map(document.objects.filter((item) => item.kind === "WALL").map((wall) => [wall.id, wall]));
  const openingsByWall = new Map<string, Array<{ index: number; offset: number; width: number }>>();
  for (const [index, object] of document.objects.entries()) {
    if (ids.has(object.id)) ctx.addIssue({ code: "custom", path: ["objects", index, "id"], message: "Object ids must be unique" });
    ids.add(object.id);
    if (object.kind !== "OPENING") continue;
    const wall = walls.get(object.wallId);
    if (!wall) {
      ctx.addIssue({ code: "custom", path: ["objects", index, "wallId"], message: "Opening wallId must refer to a wall in this document" });
      continue;
    }
    const wallLength = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
    if (wallLength <= OPENING_GEOMETRY_TOLERANCE) {
      ctx.addIssue({ code: "custom", path: ["objects", index, "wallId"], message: "Opening cannot attach to a zero-length wall" });
      continue;
    }
    if (object.offset + object.width > wallLength + OPENING_GEOMETRY_TOLERANCE) {
      ctx.addIssue({ code: "custom", path: ["objects", index], message: "Opening extends beyond the referenced wall boundary" });
      continue;
    }
    const group = openingsByWall.get(object.wallId) ?? [];
    group.push({ index, offset: object.offset, width: object.width });
    openingsByWall.set(object.wallId, group);
  }
  for (const openings of openingsByWall.values()) {
    const ordered = [...openings].sort((left, right) => left.offset - right.offset);
    for (let index = 1; index < ordered.length; index += 1) {
      const previous = ordered[index - 1]; const current = ordered[index];
      if (current.offset < previous.offset + previous.width - OPENING_GEOMETRY_TOLERANCE) ctx.addIssue({ code: "custom", path: ["objects", current.index], message: "Openings on the same wall cannot overlap" });
    }
  }
});
export type FloorLayoutDocumentDto = z.infer<typeof floorLayoutDocumentSchema>;

export const floorTableGeometrySchema = z.object({
  id: z.string().min(1), posX: finite, posY: finite, width: finite.positive().max(100_000), height: finite.positive().max(100_000), rotation: finite, shape: z.enum(["square", "round", "rect"]),
}).strict();
export type FloorTableGeometryDto = z.infer<typeof floorTableGeometrySchema>;

export const saveFloorLayoutSchema = z.object({
  document: floorLayoutDocumentSchema,
  tableGeometry: z.array(floorTableGeometrySchema).max(150),
  reason: z.string().max(240).optional(),
}).strict();
export type SaveFloorLayoutDto = z.infer<typeof saveFloorLayoutSchema>;

export const restoreFloorLayoutSchema = z.object({
  mode: z.enum(["STRICT", "SKIP_MISSING"]),
  reason: z.string().min(1).max(240),
}).strict();
export type RestoreFloorLayoutDto = z.infer<typeof restoreFloorLayoutSchema>;
