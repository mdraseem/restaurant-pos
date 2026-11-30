/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- Supertest response bodies are intentionally untyped. */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';

const run = process.env.FLOOR_LAYOUT_HTTP_E2E === '1' ? describe : describe.skip;
const verificationDatabase = 'kitchnlive_restore_verify';
const password = 'FloorLayoutHttpTest123!';
const tag = `floor-layout-http-${randomUUID().slice(0, 8)}`;

const validDocument = (suffix: string) => ({
  schemaVersion: 1,
  canvas: { minX: -100, minY: -100, width: 800, height: 600, gridSize: 20 },
  calibration: {
    status: 'UNSET',
    logicalUnitsPerMetre: null,
    source: 'LEGACY_UNVERIFIED',
    measuredAt: null,
  },
  objects: [{
    id: `wall_${suffix}`,
    kind: 'WALL',
    start: { x: 0, y: 0 },
    end: { x: 300, y: 0 },
    thickness: 12,
    height: 260,
    material: 'PAINT',
  }],
});

run('Floor layout HTTP API (PostgreSQL integration)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let manager: ReturnType<typeof request.agent>;
  let viewer: ReturnType<typeof request.agent>;
  let noView: ReturnType<typeof request.agent>;
  let restaurantId = '';
  let branchId = '';
  let otherBranchId = '';
  let floorId = '';
  let otherFloorId = '';
  let tableId = '';
  let fixtureUserIds: string[] = [];
  let baselineOperationalCounts: { orders: number; payments: number };

  const url = (path: string, targetBranchId = branchId) =>
    `/api/v1/tables/${path}?branchId=${targetBranchId}`;

  const loginAs = async (email: string) => {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/api/v1/auth/login').send({ email, password }).expect(201);
    return agent;
  };

  beforeAll(async () => {
    const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname.replace(/^\//, '');
    if (databaseName !== verificationDatabase) {
      throw new Error(`Refusing floor-layout HTTP tests outside ${verificationDatabase}; received ${databaseName || 'no database'}`);
    }

    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({
        increment: () => Promise.resolve({ totalHits: 1, timeToExpire: 60, isBlocked: false, timeToBlockExpire: 0 }),
      })
      .compile();
    app = mod.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api', { exclude: [] });
    await app.init();
    prisma = app.get(PrismaService);

    const restaurant = await prisma.restaurant.create({ data: { name: `${tag} restaurant` } });
    restaurantId = restaurant.id;
    const permissions = await prisma.permission.findMany({ where: { key: { in: ['tables.view', 'tables.manage', 'settings.manage'] } } });
    if (permissions.length !== 3) throw new Error('Expected floor-layout permissions are missing from the verification database');
    const permissionByKey = new Map(permissions.map((permission) => [permission.key, permission.id]));
    const createRole = async (name: string, keys: string[]) => {
      const role = await prisma.role.create({ data: { restaurantId, name: `${tag}-${name}`, label: name } });
      await prisma.rolePermission.createMany({ data: keys.map((key) => ({ roleId: role.id, permissionId: permissionByKey.get(key)! })) });
      return role;
    };
    const [managerRole, viewerRole, noViewRole] = await Promise.all([
      createRole('manager', ['tables.view', 'tables.manage', 'settings.manage']),
      createRole('viewer', ['tables.view']),
      createRole('no-view', []),
    ]);
    const passwordHash = await bcrypt.hash(password, 10);
    const [managerUser, viewerUser, noViewUser] = await Promise.all([
      prisma.user.create({ data: { restaurantId, roleId: managerRole.id, name: 'Layout manager', email: `${tag}-manager@example.test`, passwordHash } }),
      prisma.user.create({ data: { restaurantId, roleId: viewerRole.id, name: 'Layout viewer', email: `${tag}-viewer@example.test`, passwordHash } }),
      prisma.user.create({ data: { restaurantId, roleId: noViewRole.id, name: 'No layout access', email: `${tag}-no-view@example.test`, passwordHash } }),
    ]);
    fixtureUserIds = [managerUser.id, viewerUser.id, noViewUser.id];
    const [branch, otherBranch] = await Promise.all([
      prisma.branch.create({ data: { restaurantId, name: `${tag} branch`, address: 'Test address' } }),
      prisma.branch.create({ data: { restaurantId, name: `${tag} unassigned branch`, address: 'Test address' } }),
    ]);
    branchId = branch.id;
    otherBranchId = otherBranch.id;
    await prisma.userBranch.createMany({ data: fixtureUserIds.map((userId) => ({ userId, branchId })) });
    const [floor, otherFloor] = await Promise.all([
      prisma.floor.create({ data: { branchId, name: 'HTTP test floor' } }),
      prisma.floor.create({ data: { branchId: otherBranchId, name: 'Unassigned HTTP test floor' } }),
    ]);
    floorId = floor.id;
    otherFloorId = otherFloor.id;
    const table = await prisma.table.create({
      data: { floorId, number: `T-${tag}`, posX: -30, posY: 150, width: 90, height: 70, shape: 'rect' },
    });
    tableId = table.id;
    baselineOperationalCounts = { orders: await prisma.order.count(), payments: await prisma.payment.count() };
    [manager, viewer, noView] = await Promise.all([
      loginAs(`${tag}-manager@example.test`),
      loginAs(`${tag}-viewer@example.test`),
      loginAs(`${tag}-no-view@example.test`),
    ]);
  });

  afterAll(async () => {
    if (restaurantId) {
      await prisma.auditLog.deleteMany({ where: { userId: { in: fixtureUserIds } } });
      await prisma.userBranch.deleteMany({ where: { userId: { in: fixtureUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: fixtureUserIds } } });
      await prisma.floor.deleteMany({ where: { branchId: { in: [branchId, otherBranchId] } } });
      await prisma.branch.deleteMany({ where: { id: { in: [branchId, otherBranchId] } } });
      await prisma.role.deleteMany({ where: { restaurantId } });
      await prisma.restaurant.deleteMany({ where: { id: restaurantId } });
    }
    await app.close();
  });

  it('returns 401 before authentication and 403 for missing view permission', async () => {
    await request(app.getHttpServer()).get(url(`floors/${floorId}/layout`)).expect(401);
    await noView.get(url(`floors/${floorId}/layout`)).expect(403);
  });

  it('enforces tables.manage and explicit branch membership before writes or revision access', async () => {
    await viewer.get(url(`floors/${floorId}/layout`)).expect(200);
    await viewer.patch(url(`floors/${floorId}/layout`)).set('If-Match', `"floor-layout:${floorId}:0"`).send({ document: validDocument('viewer'), tableGeometry: [] }).expect(403);
    await viewer.get(url(`floors/${floorId}/layout/revisions`)).expect(403);
    await viewer.post(url(`floors/${floorId}/layout/revisions/1/restore`)).set('If-Match', `"floor-layout:${floorId}:0"`).send({ mode: 'STRICT', reason: 'unauthorized' }).expect(403);
    await manager.get(url(`floors/${otherFloorId}/layout`, otherBranchId)).expect(403);
    await manager.patch(url(`floors/${otherFloorId}/layout`, otherBranchId)).set('If-Match', `"floor-layout:${otherFloorId}:0"`).send({ document: validDocument('other'), tableGeometry: [] }).expect(403);
  });

  it('validates preconditions and layout documents through the routed API', async () => {
    await manager.patch(url(`floors/${floorId}/layout`)).send({ document: validDocument('missing-token'), tableGeometry: [] }).expect(428);
    const invalidDocument = {
      ...validDocument('invalid'),
      calibration: { status: 'CALIBRATED', logicalUnitsPerMetre: null, source: 'MANUAL_DIMENSION', measuredAt: null },
    };
    await manager.patch(url(`floors/${floorId}/layout`)).set('If-Match', `"floor-layout:${floorId}:0"`).send({ document: invalidDocument, tableGeometry: [] }).expect(400);
  });

  it('reads, saves, lists revisions, detects stale revisions, and restores through authenticated routes', async () => {
    const legacy = await manager.get(url(`floors/${floorId}/layout`)).expect(200);
    expect(legacy.body.revision).toBe(0);
    expect(legacy.body.tables).toEqual(expect.arrayContaining([expect.objectContaining({ id: tableId, posX: -30, posY: 150 })]));

    const saved = await manager
      .patch(url(`floors/${floorId}/layout`))
      .set('If-Match', `"floor-layout:${floorId}:0"`)
      .send({
        document: validDocument('saved'),
        tableGeometry: [{ id: tableId, posX: 20, posY: 30, width: 90, height: 70, rotation: 0, shape: 'rect' }],
        reason: 'HTTP persistence test',
      })
      .expect(200);
    expect(saved.body.revision).toBe(1);

    const history = await manager.get(url(`floors/${floorId}/layout/revisions`)).expect(200);
    expect(history.body).toEqual(expect.arrayContaining([expect.objectContaining({ revision: 1 })]));
    await manager.patch(url(`floors/${floorId}/layout`)).set('If-Match', `"floor-layout:${floorId}:0"`).send({ document: validDocument('stale'), tableGeometry: [] }).expect(409);

    const restored = await manager
      .post(url(`floors/${floorId}/layout/revisions/1/restore`))
      .set('If-Match', `"floor-layout:${floorId}:1"`)
      .send({ mode: 'STRICT', reason: 'HTTP restore test' })
      .expect(201);
    expect(restored.body.revision).toBe(2);
    expect(await prisma.table.findUniqueOrThrow({ where: { id: tableId }, select: { posX: true, posY: true } })).toMatchObject({ posX: 20, posY: 30 });
    expect({ orders: await prisma.order.count(), payments: await prisma.payment.count() }).toEqual(baselineOperationalCounts);
  });
});
