import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PrismaClient, TableStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import {
  floorLayoutDocumentSchema,
  type FloorLayoutDocumentDto,
  type SaveFloorLayoutDto,
  type SessionUser,
} from '@nodedr-restaurant/types';
import { BranchAccessService } from '../src/common/services/branch-access.service';
import { RealtimeGateway } from '../src/realtime/realtime.gateway';
import { TablesController } from '../src/modules/tables/tables.controller';
import { TablesService } from '../src/modules/tables/tables.service';
import { FloorLayoutService } from '../src/modules/tables/floor-layout.service';

const run = process.env.FLOOR_LAYOUT_INTEGRATION === '1' ? describe : describe.skip;
const verificationDatabase = 'kitchnlive_restore_verify';
const tag = `floor-layout-${randomUUID().slice(0, 8)}`;

type Fixture = {
  restaurantId: string;
  branchId: string;
  otherBranchId: string;
  floorId: string;
  otherFloorId: string;
  tableId: string;
  owner: SessionUser;
};

const documentFor = (label: string): FloorLayoutDocumentDto => ({
  schemaVersion: 1,
  canvas: { minX: -100, minY: -100, width: 800, height: 600, gridSize: 20 },
  calibration: {
    status: 'UNSET',
    logicalUnitsPerMetre: null,
    source: 'LEGACY_UNVERIFIED',
    measuredAt: null,
  },
  objects: [
    {
      id: `wall_${label}`,
      kind: 'WALL',
      start: { x: 0, y: 0 },
      end: { x: 400, y: 0 },
      thickness: 12,
      height: 260,
      material: 'PAINT',
    },
  ],
});

const geometryFor = (id: string, posX: number, posY: number) => ({
  id,
  posX,
  posY,
  width: 90,
  height: 70,
  rotation: 0,
  shape: 'rect' as const,
});

run('Floor layout persistence (PostgreSQL integration)', () => {
  const prisma = new PrismaClient();
  const realtime = { emitToBranch: jest.fn() } as unknown as RealtimeGateway;
  const floorLayouts = new FloorLayoutService(prisma as never, realtime);
  const tables = new TablesService(prisma as never, realtime, floorLayouts);
  const branchAccess = new BranchAccessService(prisma as never);
  const controller = new TablesController({} as TablesService, floorLayouts, branchAccess);
  let fixture: Fixture;
  let baselineOperationalCounts: { orders: number; payments: number };

  beforeAll(async () => {
    const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname.replace(/^\//, '');
    if (databaseName !== verificationDatabase) {
      throw new Error(`Refusing floor-layout integration tests outside ${verificationDatabase}; received ${databaseName || 'no database'}`);
    }

    const restaurant = await prisma.restaurant.create({ data: { name: `${tag} restaurant` } });
    const role = await prisma.role.create({
      data: { restaurantId: restaurant.id, name: `${tag}-manager`, label: 'Test manager' },
    });
    const owner = await prisma.user.create({
      data: {
        restaurantId: restaurant.id,
        roleId: role.id,
        name: 'Floor layout test manager',
        email: `${tag}@example.test`,
        passwordHash: 'not-used-by-this-service-integration-test',
      },
    });
    const [branch, otherBranch] = await Promise.all([
      prisma.branch.create({ data: { restaurantId: restaurant.id, name: `${tag} branch`, address: 'Test address' } }),
      prisma.branch.create({ data: { restaurantId: restaurant.id, name: `${tag} unassigned branch`, address: 'Test address' } }),
    ]);
    await prisma.userBranch.create({ data: { userId: owner.id, branchId: branch.id } });
    const [floor, otherFloor] = await Promise.all([
      prisma.floor.create({ data: { branchId: branch.id, name: 'Test floor' } }),
      prisma.floor.create({ data: { branchId: otherBranch.id, name: 'Unassigned floor' } }),
    ]);
    const table = await prisma.table.create({
      data: {
        floorId: floor.id,
        number: `T-${tag}`,
        status: TableStatus.OCCUPIED,
        qrToken: `qr-${tag}`,
        posX: -40,
        posY: 160,
        width: 90,
        height: 70,
        shape: 'rect',
      },
    });

    baselineOperationalCounts = {
      orders: await prisma.order.count(),
      payments: await prisma.payment.count(),
    };
    fixture = {
      restaurantId: restaurant.id,
      branchId: branch.id,
      otherBranchId: otherBranch.id,
      floorId: floor.id,
      otherFloorId: otherFloor.id,
      tableId: table.id,
      owner: {
        id: owner.id,
        restaurantId: restaurant.id,
        name: owner.name,
        roleId: role.id,
        roleName: role.name,
        permissions: ['tables.view', 'tables.manage', 'settings.manage'],
      },
    };
  });

  afterAll(async () => {
    if (fixture) {
      await prisma.auditLog.deleteMany({ where: { userId: fixture.owner.id } });
      await prisma.userBranch.deleteMany({ where: { userId: fixture.owner.id } });
      await prisma.user.deleteMany({ where: { id: fixture.owner.id } });
      await prisma.floor.deleteMany({ where: { branchId: { in: [fixture.branchId, fixture.otherBranchId] } } });
      await prisma.branch.deleteMany({ where: { id: { in: [fixture.branchId, fixture.otherBranchId] } } });
      await prisma.role.deleteMany({ where: { restaurantId: fixture.restaurantId } });
      await prisma.restaurant.deleteMany({ where: { id: fixture.restaurantId } });
    }
    await prisma.$disconnect();
  });

  it('preserves legacy geometry until an explicit layout save, then persists and reads the document', async () => {
    const legacy = await floorLayouts.get(fixture.branchId, fixture.floorId);
    expect(legacy.revision).toBe(0);
    expect(legacy.tables).toEqual(expect.arrayContaining([expect.objectContaining({ id: fixture.tableId, posX: -40, posY: 160 })]));

    const result = await floorLayouts.save(fixture.branchId, fixture.floorId, fixture.owner.id, 0, {
      document: documentFor('initial'),
      tableGeometry: [geometryFor(fixture.tableId, 20, 30)],
      reason: 'Initial architectural layout',
    });

    expect(result.revision).toBe(1);
    expect(result.document.objects).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'wall_initial' })]));
    const persisted = await floorLayouts.get(fixture.branchId, fixture.floorId);
    expect(persisted.revision).toBe(1);
    expect(persisted.tables).toEqual(expect.arrayContaining([expect.objectContaining({ id: fixture.tableId, posX: 20, posY: 30 })]));
  });

  it('allows exactly one same-revision save and reports a revision conflict to the loser', async () => {
    const sameRevision = 1;
    const attempts = await Promise.allSettled([
      floorLayouts.save(fixture.branchId, fixture.floorId, fixture.owner.id, sameRevision, {
        document: documentFor('concurrent_a'),
        tableGeometry: [geometryFor(fixture.tableId, 40, 50)],
      }),
      floorLayouts.save(fixture.branchId, fixture.floorId, fixture.owner.id, sameRevision, {
        document: documentFor('concurrent_b'),
        tableGeometry: [geometryFor(fixture.tableId, 60, 70)],
      }),
    ]);

    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
    const rejected = attempts.find((attempt) => attempt.status === 'rejected');
    expect(rejected).toBeDefined();
    expect((rejected as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
    expect((await floorLayouts.get(fixture.branchId, fixture.floorId)).revision).toBe(2);
  });

  it('increments the layout revision when the established table geometry path changes a table', async () => {
    await tables.updateTableLayout(fixture.branchId, [{ id: fixture.tableId, posX: 80, posY: 90, width: 90, height: 70, rotation: 15 }], fixture.owner.id);
    const current = await floorLayouts.get(fixture.branchId, fixture.floorId);
    expect(current.revision).toBe(3);
    expect(current.tables).toEqual(expect.arrayContaining([expect.objectContaining({ id: fixture.tableId, posX: 80, posY: 90, rotation: 15 })]));
  });

  it('enforces explicit branch membership for layout reads and writes', async () => {
    await expect(controller.getFloorLayout(fixture.owner, fixture.otherBranchId, fixture.otherFloorId)).rejects.toBeInstanceOf(ForbiddenException);
    const body: SaveFloorLayoutDto = { document: documentFor('forbidden'), tableGeometry: [] };
    await expect(controller.saveFloorLayout(fixture.owner, fixture.otherBranchId, fixture.otherFloorId, '"floor-layout:ignored:0"', body)).rejects.toBeInstanceOf(ForbiddenException);
    expect(await prisma.floorLayout.count({ where: { floorId: fixture.otherFloorId } })).toBe(0);
  });

  it('records immutable architectural and geometry snapshots, and restores geometry without changing operations', async () => {
    const history = await floorLayouts.listRevisions(fixture.branchId, fixture.floorId, 10);
    expect(history.map((revision) => revision.revision)).toEqual(expect.arrayContaining([1, 2, 3]));
    const initial = await floorLayouts.previewRevision(fixture.branchId, fixture.floorId, 1);
    expect(initial.document).toEqual(expect.objectContaining({ objects: expect.arrayContaining([expect.objectContaining({ id: 'wall_initial' })]) }));
    expect(initial.tableGeometrySnapshot).toEqual(expect.arrayContaining([expect.objectContaining({ id: fixture.tableId, posX: 20, posY: 30 })]));

    const beforeRestore = await prisma.table.findUniqueOrThrow({ where: { id: fixture.tableId }, select: { status: true, qrToken: true } });
    const restored = await floorLayouts.restore(fixture.branchId, fixture.floorId, fixture.owner.id, 3, 1, { mode: 'STRICT', reason: 'Verify snapshot restore' }, true);
    expect(restored.revision).toBe(4);
    const afterRestore = await prisma.table.findUniqueOrThrow({ where: { id: fixture.tableId }, select: { posX: true, posY: true, status: true, qrToken: true } });
    expect(afterRestore).toMatchObject({ posX: 20, posY: 30, status: beforeRestore.status, qrToken: beforeRestore.qrToken });
    expect({ orders: await prisma.order.count(), payments: await prisma.payment.count() }).toEqual(baselineOperationalCounts);
  });

  it('rejects invalid calibration documents before persistence', async () => {
    const invalid = { ...documentFor('invalid'), calibration: { status: 'CALIBRATED', logicalUnitsPerMetre: null, source: 'MANUAL_DIMENSION', measuredAt: null } };
    expect(() => floorLayoutDocumentSchema.parse(invalid)).toThrow('logicalUnitsPerMetre');
    expect(await floorLayouts.get(fixture.branchId, fixture.floorId)).toMatchObject({ revision: 4 });
  });
});
