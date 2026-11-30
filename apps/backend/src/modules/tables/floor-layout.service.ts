import { ConflictException, Injectable, NotFoundException, PayloadTooLargeException, UnprocessableEntityException } from '@nestjs/common';
import type { FloorLayoutDocumentDto, FloorTableGeometryDto, RestoreFloorLayoutDto, SaveFloorLayoutDto } from '@nodedr-restaurant/types';
import type { Prisma, PrismaClient } from '@prisma/client';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import { PrismaService } from '../../prisma/prisma.service';

const MAX_DOCUMENT_BYTES = 512 * 1024;
const GEOMETRY_FIELDS = ['posX', 'posY', 'width', 'height', 'rotation', 'shape'] as const;
type Transaction = Prisma.TransactionClient;

type GeometryTable = { id: string; posX: number; posY: number; width: number; height: number; rotation: number; shape: string };

@Injectable()
export class FloorLayoutService {
  constructor(private readonly prisma: PrismaService, private readonly realtime: RealtimeGateway) {}

  async get(branchId: string, floorId: string) {
    const floor = await this.prisma.floor.findFirst({ where: { id: floorId, branchId }, include: { layout: true, tables: { select: { id: true, posX: true, posY: true, width: true, height: true, rotation: true, shape: true } } } });
    if (!floor) throw new NotFoundException('Floor not found');
    return { floor: { id: floor.id, name: floor.name, sortOrder: floor.sortOrder }, revision: floor.layout?.revision ?? 0, document: floor.layout?.document ?? this.legacyDocument(floor.tables), tables: floor.tables };
  }

  async save(branchId: string, floorId: string, userId: string, expectedRevision: number, dto: SaveFloorLayoutDto) {
    this.assertDocumentSize(dto.document);
    const result = await this.prisma.$transaction(async (tx) => {
      const floor = await tx.floor.findFirst({ where: { id: floorId, branchId }, include: { layout: true, tables: { select: { id: true, posX: true, posY: true, width: true, height: true, rotation: true, shape: true } } } });
      if (!floor) throw new NotFoundException('Floor not found');
      await this.assertGeometryOwnership(tx, floorId, dto.tableGeometry);
      if (!floor.layout && expectedRevision !== 0) throw this.conflict(floorId, expectedRevision, 0);
      if (floor.layout && floor.layout.revision !== expectedRevision) throw this.conflict(floorId, expectedRevision, floor.layout.revision);
      for (const table of dto.tableGeometry) await tx.table.update({ where: { id: table.id }, data: this.geometryData(table) });
      const nextRevision = (floor.layout?.revision ?? 0) + 1;
      const layout = floor.layout
        ? await this.compareAndSwapLayout(tx, floor.layout.id, expectedRevision, { document: dto.document as Prisma.InputJsonValue, schemaVersion: dto.document.schemaVersion, coordinateMode: dto.document.calibration.status === 'CALIBRATED' ? 'CALIBRATED' : 'LEGACY_LOGICAL', revision: nextRevision, updatedByUserId: userId }, floorId)
        : await tx.floorLayout.create({ data: { floorId, document: dto.document as Prisma.InputJsonValue, schemaVersion: dto.document.schemaVersion, coordinateMode: dto.document.calibration.status === 'CALIBRATED' ? 'CALIBRATED' : 'LEGACY_LOGICAL', revision: nextRevision, updatedByUserId: userId } });
      const tables = await this.snapshotTables(tx, floorId);
      await this.recordRevision(tx, layout.id, nextRevision, dto.document, tables, userId, { source: 'planner', tableIds: dto.tableGeometry.map((table) => table.id), reason: dto.reason ?? null });
      await tx.auditLog.create({ data: { userId, action: 'floor_layout.saved', entity: 'FloorLayout', entityId: layout.id, metadata: { floorId, branchId, revision: nextRevision, tableIds: dto.tableGeometry.map((table) => table.id) } } });
      return { floor: { id: floor.id, name: floor.name, sortOrder: floor.sortOrder }, revision: nextRevision, document: dto.document, tables };
    });
    this.realtime.emitToBranch(branchId, 'floor.layout.updated', { floorId, revision: result.revision });
    return result;
  }

  async listRevisions(branchId: string, floorId: string, take: number) {
    const floor = await this.prisma.floor.findFirst({ where: { id: floorId, branchId }, select: { layout: { select: { id: true } } } });
    if (!floor) throw new NotFoundException('Floor not found');
    if (!floor.layout) return [];
    return this.prisma.floorLayoutRevision.findMany({ where: { floorLayoutId: floor.layout.id }, orderBy: { revision: 'desc' }, take, select: { revision: true, createdAt: true, actorUserId: true, changeSummary: true } });
  }

  async previewRevision(branchId: string, floorId: string, revision: number) {
    const floor = await this.prisma.floor.findFirst({ where: { id: floorId, branchId }, include: { layout: true, tables: { select: { id: true } } } });
    if (!floor?.layout) throw new NotFoundException('Floor layout not found');
    const snapshot = await this.prisma.floorLayoutRevision.findUnique({ where: { floorLayoutId_revision: { floorLayoutId: floor.layout.id, revision } } });
    if (!snapshot) throw new NotFoundException('Floor layout revision not found');
    const snapshotTables = snapshot.tableGeometrySnapshot as unknown as GeometryTable[];
    const currentIds = new Set(floor.tables.map((table) => table.id));
    const missingTableIds = snapshotTables.filter((table) => !currentIds.has(table.id)).map((table) => table.id);
    return { revision: snapshot.revision, document: snapshot.document, tableGeometrySnapshot: snapshotTables, restorePreview: { restorableTableIds: snapshotTables.filter((table) => currentIds.has(table.id)).map((table) => table.id), missingTableIds, warnings: missingTableIds.length ? ['Missing tables will never be recreated.'] : [] } };
  }

  async restore(branchId: string, floorId: string, userId: string, expectedRevision: number, sourceRevision: number, dto: RestoreFloorLayoutDto, allowPartial: boolean) {
    if (dto.mode === 'SKIP_MISSING' && !allowPartial) throw new UnprocessableEntityException('Partial restore requires settings.manage');
    const preview = await this.previewRevision(branchId, floorId, sourceRevision);
    if (preview.restorePreview.missingTableIds.length && dto.mode === 'STRICT') throw new UnprocessableEntityException({ code: 'FLOOR_LAYOUT_RESTORE_INCOMPLETE', missingTableIds: preview.restorePreview.missingTableIds });
    const document = preview.document as unknown as FloorLayoutDocumentDto;
    const geometry = (preview.tableGeometrySnapshot as GeometryTable[])
      .filter((table) => !preview.restorePreview.missingTableIds.includes(table.id))
      .map((table) => ({ ...table, shape: this.layoutShape(table.shape) }));
    return this.save(branchId, floorId, userId, expectedRevision, { document, tableGeometry: geometry, reason: dto.reason });
  }

  /** Called by existing table paths inside their own transaction. */
  async advanceForTableGeometry(tx: Transaction, branchId: string, floorId: string, userId: string | undefined, changeSummary: Prisma.InputJsonValue) {
    const floor = await tx.floor.findFirst({ where: { id: floorId, branchId }, include: { layout: true, tables: { select: { id: true, posX: true, posY: true, width: true, height: true, rotation: true, shape: true } } } });
    if (!floor) throw new NotFoundException('Floor not found');
    const document = (floor.layout?.document as unknown as FloorLayoutDocumentDto | undefined) ?? this.legacyDocument(floor.tables);
    const revision = (floor.layout?.revision ?? 0) + 1;
    const layout = floor.layout
      ? await tx.floorLayout.update({ where: { id: floor.layout.id }, data: { revision: { increment: 1 }, updatedByUserId: userId ?? null } })
      : await tx.floorLayout.create({ data: { floorId, document: document as Prisma.InputJsonValue, schemaVersion: document.schemaVersion, coordinateMode: document.calibration.status === 'CALIBRATED' ? 'CALIBRATED' : 'LEGACY_LOGICAL', revision, updatedByUserId: userId ?? null } });
    const tables = await this.snapshotTables(tx, floorId);
    await this.recordRevision(tx, layout.id, layout.revision, layout.document as unknown as FloorLayoutDocumentDto, tables, userId, changeSummary);
    return layout.revision;
  }

  emitUpdated(branchId: string, floorId: string, revision: number) { this.realtime.emitToBranch(branchId, 'floor.layout.updated', { floorId, revision }); }

  affectsGeometry(dto: Record<string, unknown>) { return GEOMETRY_FIELDS.some((field) => field in dto); }

  private async assertGeometryOwnership(tx: Transaction, floorId: string, geometry: FloorTableGeometryDto[]) {
    if (new Set(geometry.map((table) => table.id)).size !== geometry.length) throw new UnprocessableEntityException('Each table can appear only once in a layout save');
    const owned = await tx.table.findMany({ where: { id: { in: geometry.map((table) => table.id) }, floorId }, select: { id: true } });
    if (owned.length !== geometry.length) throw new UnprocessableEntityException('One or more tables do not belong to this floor');
  }

  private geometryData(table: FloorTableGeometryDto) { return { posX: table.posX, posY: table.posY, width: table.width, height: table.height, rotation: this.normaliseRotation(table.rotation), shape: table.shape }; }

  private layoutShape(shape: string): FloorTableGeometryDto['shape'] {
    if (shape === 'square' || shape === 'round' || shape === 'rect') return shape;
    throw new UnprocessableEntityException(`Unsupported table shape in layout snapshot: ${shape}`);
  }

  private async snapshotTables(tx: Transaction, floorId: string): Promise<GeometryTable[]> {
    return tx.table.findMany({ where: { floorId }, select: { id: true, posX: true, posY: true, width: true, height: true, rotation: true, shape: true }, orderBy: { id: 'asc' } });
  }

  private async recordRevision(tx: Transaction, floorLayoutId: string, revision: number, document: FloorLayoutDocumentDto, tables: GeometryTable[], userId: string | undefined, changeSummary: Prisma.InputJsonValue) {
    await tx.floorLayoutRevision.create({ data: { floorLayoutId, revision, document: document as Prisma.InputJsonValue, tableGeometrySnapshot: tables as unknown as Prisma.InputJsonValue, changeSummary, actorUserId: userId ?? null } });
  }

  private async compareAndSwapLayout(tx: Transaction, layoutId: string, expectedRevision: number, data: Prisma.FloorLayoutUpdateInput, floorId: string) {
    const updated = await tx.floorLayout.updateMany({ where: { id: layoutId, revision: expectedRevision }, data });
    if (updated.count !== 1) {
      const current = await tx.floorLayout.findUnique({ where: { id: layoutId }, select: { revision: true } });
      throw this.conflict(floorId, expectedRevision, current?.revision ?? 0);
    }
    return tx.floorLayout.findUniqueOrThrow({ where: { id: layoutId } });
  }

  private legacyDocument(tables: GeometryTable[]): FloorLayoutDocumentDto {
    const minX = Math.min(0, ...tables.map((table) => table.posX - 100));
    const minY = Math.min(0, ...tables.map((table) => table.posY - 100));
    const maxX = Math.max(600, ...tables.map((table) => table.posX + table.width + 100));
    const maxY = Math.max(320, ...tables.map((table) => table.posY + table.height + 100));
    return { schemaVersion: 1, canvas: { minX, minY, width: maxX - minX, height: maxY - minY, gridSize: 20 }, calibration: { status: 'UNSET', logicalUnitsPerMetre: null, source: 'LEGACY_UNVERIFIED', measuredAt: null }, objects: [] };
  }

  private assertDocumentSize(document: FloorLayoutDocumentDto) { if (Buffer.byteLength(JSON.stringify(document), 'utf8') > MAX_DOCUMENT_BYTES) throw new PayloadTooLargeException('Floor layout document exceeds 512 KB'); }
  private normaliseRotation(rotation: number) { return ((rotation % 360) + 360) % 360; }
  private conflict(floorId: string, expectedRevision: number, currentRevision: number) { return new ConflictException({ code: 'FLOOR_LAYOUT_REVISION_CONFLICT', floorId, expectedRevision, currentRevision }); }
}
