import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  BulkTableCreateDto,
  FloorDto,
  FloorUpdateDto,
  TableDto,
  TableLayoutUpdateDto,
  TableStatusDto,
  TableUpdateDto,
} from '@nodedr-restaurant/types';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import { FloorLayoutService } from './floor-layout.service';

@Injectable()
export class TablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly floorLayouts: FloorLayoutService,
  ) {}

  listFloors(branchId: string) {
    return this.prisma.floor.findMany({
      where: { branchId },
      orderBy: { sortOrder: 'asc' },
      include: {
        tables: {
          include: { assignedWaiter: { select: { id: true, name: true } } },
        },
      },
    });
  }

  createFloor(branchId: string, dto: FloorDto) {
    return this.prisma.floor.create({ data: { ...dto, branchId } });
  }

  async updateFloor(branchId: string, id: string, dto: FloorUpdateDto) {
    await this.assertFloorInBranch(branchId, id);
    return this.prisma.floor.update({ where: { id }, data: dto });
  }

  async createTable(branchId: string, dto: TableDto, userId?: string) {
    await this.assertFloorInBranch(branchId, dto.floorId);
    const { table, revision } = await this.prisma.$transaction(async (tx) => {
      const table = await tx.table.create({ data: dto });
      const revision = await this.floorLayouts.advanceForTableGeometry(tx, branchId, dto.floorId, userId, { source: 'table.create', tableIds: [table.id] });
      return { table, revision };
    });
    this.realtime.emitToBranch(branchId, 'table.updated', table);
    this.floorLayouts.emitUpdated(branchId, dto.floorId, revision);
    return table;
  }

  async createTables(branchId: string, dto: BulkTableCreateDto, userId?: string) {
    await this.assertFloorInBranch(branchId, dto.floorId);

    const numbers = dto.numbers.map((n) => n.trim()).filter(Boolean);
    const duplicatesInBatch = numbers.filter(
      (n, i) => numbers.indexOf(n) !== i,
    );
    if (duplicatesInBatch.length > 0) {
      throw new BadRequestException(
        `Table numbers must be unique: ${[...new Set(duplicatesInBatch)].join(', ')} ${duplicatesInBatch.length > 1 ? 'are' : 'is'} repeated.`,
      );
    }

    const existing = await this.prisma.table.findMany({
      where: { floorId: dto.floorId, number: { in: numbers } },
      select: { number: true },
    });
    if (existing.length > 0) {
      const clashes = existing.map((t) => t.number).join(', ');
      throw new BadRequestException(
        `These table numbers already exist on this floor: ${clashes}. Choose different numbers.`,
      );
    }

    const { tables, revision } = await this.prisma.$transaction(async (tx) => {
      const tables = await Promise.all(numbers.map((number, index) =>
        tx.table.create({
          data: {
            floorId: dto.floorId,
            number,
            capacity: dto.capacity,
            shape: dto.shape,
            color: dto.color,
            posX: 20 + (index % 5) * 100,
            posY: 20 + Math.floor(index / 5) * 100,
          },
        }),
      ));
      const revision = await this.floorLayouts.advanceForTableGeometry(tx, branchId, dto.floorId, userId, { source: 'table.bulk_create', tableIds: tables.map((table) => table.id) });
      return { tables, revision };
    });
    tables.forEach((table) =>
      this.realtime.emitToBranch(branchId, 'table.updated', table),
    );
    this.floorLayouts.emitUpdated(branchId, dto.floorId, revision);
    return tables;
  }

  async updateTable(branchId: string, id: string, dto: TableUpdateDto, userId?: string) {
    await this.assertTableInBranch(branchId, id);
    const geometryChanged = this.floorLayouts.affectsGeometry(dto);
    const result = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.table.findUniqueOrThrow({ where: { id }, select: { floorId: true } });
      const table = await tx.table.update({ where: { id }, data: dto });
      const revision = geometryChanged ? await this.floorLayouts.advanceForTableGeometry(tx, branchId, existing.floorId, userId, { source: 'table.update', tableIds: [id] }) : null;
      return { table, floorId: existing.floorId, revision };
    });
    const table = result.table;
    this.realtime.emitToBranch(branchId, 'table.updated', table);
    if (result.revision !== null) this.floorLayouts.emitUpdated(branchId, result.floorId, result.revision);
    return table;
  }

  async updateTableLayout(branchId: string, updates: TableLayoutUpdateDto[], userId?: string) {
    const owned = await this.prisma.table.findMany({
      where: { id: { in: updates.map((u) => u.id) }, floor: { branchId } },
      select: { id: true, floorId: true },
    });
    if (owned.length !== updates.length) {
      throw new BadRequestException(
        'One or more tables are invalid for this branch',
      );
    }

    const { results, revisions } = await this.prisma.$transaction(async (tx) => {
      const results = await Promise.all(updates.map(({ id, ...rest }) => tx.table.update({ where: { id }, data: rest })));
      const revisions = await Promise.all([...new Set(owned.map((table) => table.floorId))].map(async (floorId) => ({ floorId, revision: await this.floorLayouts.advanceForTableGeometry(tx, branchId, floorId, userId, { source: 'table.layout', tableIds: owned.filter((table) => table.floorId === floorId).map((table) => table.id) }) })));
      return { results, revisions };
    });
    this.realtime.emitToBranch(branchId, 'table.layout.updated', results);
    revisions.forEach(({ floorId, revision }) => this.floorLayouts.emitUpdated(branchId, floorId, revision));
    return results;
  }

  async updateTableStatus(
    branchId: string,
    id: string,
    status: TableStatusDto,
    assignedWaiterId?: string,
  ) {
    await this.assertTableInBranch(branchId, id);
    // A table with an unpaid bill cannot be marked free/reserved/cleaning by
    // hand - that is how a live order ended up hidden behind an "Available"
    // tile. Pay or cancel the bill first (both release the table themselves).
    if (status !== 'OCCUPIED') {
      const open = await this.prisma.order.findFirst({
        where: { tableId: id, status: 'OPEN' },
        select: { orderNumber: true },
      });
      if (open) {
        throw new ConflictException(
          `This table has an open bill (#${open.orderNumber}) - pay or cancel it first`,
        );
      }
    }
    const table = await this.prisma.table.update({
      where: { id },
      data: {
        status,
        statusSince: new Date(),
        ...(assignedWaiterId ? { assignedWaiterId } : {}),
      },
    });
    this.realtime.emitToBranch(branchId, 'table.updated', table);
    return table;
  }

  async deleteTable(branchId: string, id: string, userId?: string) {
    await this.assertTableInBranch(branchId, id);
    const { floorId, revision } = await this.prisma.$transaction(async (tx) => {
      const table = await tx.table.findUniqueOrThrow({ where: { id }, select: { floorId: true } });
      await tx.table.delete({ where: { id } });
      const revision = await this.floorLayouts.advanceForTableGeometry(tx, branchId, table.floorId, userId, { source: 'table.delete', tableIds: [id] });
      return { floorId: table.floorId, revision };
    });
    this.realtime.emitToBranch(branchId, 'table.deleted', { id });
    this.floorLayouts.emitUpdated(branchId, floorId, revision);
    return { ok: true };
  }

  async rotateQrToken(branchId: string, id: string) {
    const table = await this.prisma.table.findFirst({
      where: { id, floor: { branchId } },
    });
    if (!table) throw new NotFoundException('Table not found');

    // opaque, unguessable token — not the table's own id, so a leaked QR
    // image can't be used to enumerate other tables' ids/data
    const qrToken = randomBytes(16).toString('hex');
    return this.prisma.table.update({ where: { id }, data: { qrToken } });
  }

  private async assertFloorInBranch(branchId: string, floorId: string) {
    const floor = await this.prisma.floor.findFirst({
      where: { id: floorId, branchId },
    });
    if (!floor) throw new NotFoundException('Floor not found');
  }

  private async assertTableInBranch(branchId: string, tableId: string) {
    const table = await this.prisma.table.findFirst({
      where: { id: tableId, floor: { branchId } },
    });
    if (!table) throw new NotFoundException('Table not found');
  }

  /** Open guest requests (call waiter / bring bill) for a branch. */
  listOpenRequests(branchId: string) {
    return this.prisma.tableRequest.findMany({
      where: { branchId, resolvedAt: null },
      include: { table: { select: { id: true, number: true, name: true } } },
      orderBy: { createdAt: 'asc' },
    });
  }

  async resolveRequest(branchId: string, id: string) {
    const request = await this.prisma.tableRequest.findFirst({
      where: { id, branchId },
    });
    if (!request) throw new NotFoundException('Request not found');
    const updated = await this.prisma.tableRequest.update({
      where: { id },
      data: { resolvedAt: new Date() },
    });
    this.realtime.emitToBranch(branchId, 'table.request', { id });
    return updated;
  }
}
