/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return -- supertest bodies are untyped by design */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

const run =
  process.env.ORDER_HTTP_SAFETY_E2E === '1' ? describe : describe.skip;
const testDatabase = 'kitchnlive_settlement_concurrency';
const tag = `order-http-${randomUUID().slice(0, 8)}`;
const password = 'Stage3G3-TestOnly-Password';

type Agent = ReturnType<typeof request.agent>;
type BranchFixture = { id: string; tableId: string; menuItemId: string };

run('order HTTP safety (PostgreSQL integration)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let branchA: BranchFixture;
  let branchB: BranchFixture;
  let full: Agent;
  let limited: Agent;
  let kitchen: Agent;
  let otherBranchUser: Agent;
  const userIds: string[] = [];
  const roleIds: string[] = [];
  const orderIds: string[] = [];
  const branchIds: string[] = [];

  const q = (branchId: string) => `?branchId=${branchId}`;
  const orderPayload = (fixture: BranchFixture) => ({
    type: 'DINE_IN',
    tableId: fixture.tableId,
    items: [{ menuItemId: fixture.menuItemId, quantity: 1, modifierIds: [] }],
  });

  const createOrder = async (agent: Agent, fixture: BranchFixture) => {
    const response = await agent
      .post(`/api/v1/orders${q(fixture.id)}`)
      .send(orderPayload(fixture))
      .expect(201);
    orderIds.push(response.body.id);
    return response.body;
  };

  beforeAll(async () => {
    const databaseName = new URL(
      process.env.DATABASE_URL ?? '',
    ).pathname.replace(/^\//, '');
    if (databaseName !== testDatabase) {
      throw new Error(
        `Refusing HTTP safety tests outside ${testDatabase}; received ${databaseName || 'no database'}`,
      );
    }

    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({
        increment: () =>
          Promise.resolve({
            totalHits: 1,
            timeToExpire: 60,
            isBlocked: false,
            timeToBlockExpire: 0,
          }),
      })
      .compile();
    app = module.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api', { exclude: [] });
    await app.init();
    prisma = app.get(PrismaService);

    const restaurantId = 'demo-restaurant';
    const permissionKeys = [
      'orders.create',
      'orders.edit',
      'orders.cancel',
      'orders.accept',
      'bills.print',
      'discounts.apply',
      'tables.view',
      'tables.manage',
      'kds.manage',
    ];
    const permissions = await prisma.permission.findMany({
      where: { key: { in: permissionKeys } },
    });
    const permissionByKey = new Map(
      permissions.map((permission) => [permission.key, permission.id]),
    );
    const createRole = async (name: string, keys: string[]) => {
      const role = await prisma.role.create({
        data: {
          restaurantId,
          name: `${tag}-${name}`,
          label: `${tag} ${name}`,
          isSystem: false,
          permissions: {
            create: keys.map((key) => ({
              permissionId: permissionByKey.get(key)!,
            })),
          },
        },
      });
      roleIds.push(role.id);
      return role.id;
    };
    const [fullRoleId, limitedRoleId, kitchenRoleId] = await Promise.all([
      createRole('full', permissionKeys),
      createRole('limited', ['orders.create']),
      createRole('kitchen', ['kds.manage', 'orders.accept']),
    ]);

    const createBranch = async (suffix: string): Promise<BranchFixture> => {
      const branch = await prisma.branch.create({
        data: { restaurantId, name: `${tag} ${suffix}`, address: 'Test only' },
      });
      branchIds.push(branch.id);
      const floor = await prisma.floor.create({
        data: { branchId: branch.id, name: 'Test floor' },
      });
      const table = await prisma.table.create({
        data: { floorId: floor.id, number: `${tag}-${suffix}`, capacity: 4 },
      });
      const category = await prisma.menuCategory.create({
        data: { branchId: branch.id, name: `${tag} menu` },
      });
      const menuItem = await prisma.menuItem.create({
        data: {
          branchId: branch.id,
          categoryId: category.id,
          name: `${tag} item`,
          price: 100,
          taxRatePercent: 0,
        },
      });
      await prisma.branchTaxProfileVersion.create({
        data: {
          branchId: branch.id,
          version: 1,
          country: 'AU',
          currency: 'AUD',
          locale: 'en-AU',
          timezone: 'Australia/Sydney',
          taxRegime: 'AU_GST',
          taxMode: 'INCLUSIVE',
          issuancePolicy: 'ON_FINAL_SETTLEMENT',
        },
      });
      return { id: branch.id, tableId: table.id, menuItemId: menuItem.id };
    };
    [branchA, branchB] = await Promise.all([
      createBranch('A'),
      createBranch('B'),
    ]);

    const passwordHash = await bcrypt.hash(password, 12);
    const createUser = async (
      name: string,
      roleId: string,
      branchId: string,
    ) => {
      const user = await prisma.user.create({
        data: {
          restaurantId,
          roleId,
          name,
          email: `${tag}-${name}@example.test`,
          passwordHash,
          branches: { create: { branchId } },
        },
      });
      userIds.push(user.id);
      const agent = request.agent(app.getHttpServer());
      await agent
        .post('/api/v1/auth/login')
        .send({ email: user.email, password })
        .expect(201);
      return agent;
    };
    [full, limited, kitchen, otherBranchUser] = await Promise.all([
      createUser('full', fullRoleId, branchA.id),
      createUser('limited', limitedRoleId, branchA.id),
      createUser('kitchen', kitchenRoleId, branchA.id),
      createUser('other-branch', fullRoleId, branchB.id),
    ]);
  });

  beforeEach(async () => {
    const table = await prisma.table.create({
      data: {
        floorId: (
          await prisma.floor.findFirstOrThrow({
            where: { branchId: branchA.id },
          })
        ).id,
        number: `${tag}-A-${randomUUID().slice(0, 6)}`,
        capacity: 4,
      },
    });
    branchA = { ...branchA, tableId: table.id };
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.auditLog.deleteMany({
        where: {
          OR: [{ userId: { in: userIds } }, { entityId: { in: orderIds } }],
        },
      });
      await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await prisma.role.deleteMany({ where: { id: { in: roleIds } } });
      await prisma.branch.deleteMany({ where: { id: { in: branchIds } } });
    }
    await app.close();
  });

  it('rejects unauthenticated and malformed-session order mutations', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/orders${q(branchA.id)}`)
      .send(orderPayload(branchA))
      .expect(401);
    await request(app.getHttpServer())
      .post(`/api/v1/orders${q(branchA.id)}`)
      .set('Cookie', 'nodedr_session=invalid')
      .send(orderPayload(branchA))
      .expect(401);
  });

  it('enforces operation permissions and explicit branch membership through HTTP', async () => {
    const localOrder = await createOrder(limited, branchA);
    await limited
      .post(`/api/v1/orders/${localOrder.id}/checkout${q(branchA.id)}`)
      .send({ payments: [{ method: 'CASH', amount: 100 }] })
      .expect(403);
    await limited
      .post(`/api/v1/orders/${localOrder.id}/cancel${q(branchA.id)}`)
      .send({ reason: 'Not allowed' })
      .expect(403);

    const foreignOrder = await createOrder(otherBranchUser, branchB);
    await full
      .get(`/api/v1/orders/${foreignOrder.id}${q(branchB.id)}`)
      .expect(403);
    await full
      .patch(`/api/v1/orders/${foreignOrder.id}${q(branchB.id)}`)
      .send({ notes: 'cross branch' })
      .expect(403);
    await full
      .post(`/api/v1/orders/${foreignOrder.id}/checkout${q(branchB.id)}`)
      .send({ payments: [{ method: 'CASH', amount: 100 }] })
      .expect(403);
    await full
      .patch(`/api/v1/tables/${branchB.tableId}/status${q(branchB.id)}`)
      .send({ status: 'AVAILABLE' })
      .expect(403);
  });

  it('enforces discount permission and branch scope for adjustment endpoints', async () => {
    const order = await createOrder(full, branchA);
    const detail = await full
      .get(`/api/v1/orders/${order.id}${q(branchA.id)}`)
      .expect(200);
    const body = {
      scope: 'ORDER',
      requestedDiscountMinor: 1,
      eligibleOrderItemIds: [detail.body.items[0].id],
      reason: 'test',
      requestId: randomUUID(),
    };
    const created = await full
      .post(`/api/v1/orders/${order.id}/adjustments/discount${q(branchA.id)}`)
      .send(body)
      .expect(201);
    await full
      .get(`/api/v1/orders/${order.id}/adjustments${q(branchA.id)}`)
      .expect(200);
    await limited
      .post(`/api/v1/orders/${order.id}/adjustments/discount${q(branchA.id)}`)
      .send({ ...body, requestId: randomUUID() })
      .expect(403);
    await otherBranchUser
      .post(`/api/v1/orders/${order.id}/adjustments/discount${q(branchA.id)}`)
      .send({ ...body, requestId: randomUUID() })
      .expect(403);
    await otherBranchUser
      .get(`/api/v1/orders/${order.id}/adjustments${q(branchA.id)}`)
      .expect(403);
    expect(
      await prisma.orderAdjustment.count({ where: { id: created.body.id } }),
    ).toBe(1);
  });

  it('creates and changes an open order, while enforcing kitchen transitions', async () => {
    const order = await createOrder(full, branchA);
    expect(
      (await prisma.table.findUniqueOrThrow({ where: { id: branchA.tableId } }))
        .status,
    ).toBe('OCCUPIED');
    await full
      .post(`/api/v1/orders/${order.id}/items${q(branchA.id)}`)
      .send({
        items: [
          { menuItemId: branchA.menuItemId, quantity: 1, modifierIds: [] },
        ],
      })
      .expect(201);
    const detail = await full
      .get(`/api/v1/orders/${order.id}${q(branchA.id)}`)
      .expect(200);
    const kotId = detail.body.kots[0].id as string;
    await kitchen
      .patch(`/api/v1/kds/tickets/${kotId}/status${q(branchA.id)}`)
      .send({ status: 'READY' })
      .expect(409);
    for (const status of ['ACCEPTED', 'PREPARING', 'READY', 'SERVED']) {
      await kitchen
        .patch(`/api/v1/kds/tickets/${kotId}/status${q(branchA.id)}`)
        .send({ status })
        .expect(200);
    }
    await full
      .post(`/api/v1/orders/${order.id}/cancel${q(branchA.id)}`)
      .send({ reason: 'Too late' })
      .expect(400);
  });

  it('preserves financial integrity for invalid, partial, split, and retried payments', async () => {
    const order = await createOrder(full, branchA);
    await full
      .post(`/api/v1/orders/${order.id}/checkout${q(branchA.id)}`)
      .send({ payments: [{ method: 'CARD', amount: 101 }] })
      .expect(400);
    expect(await prisma.payment.count({ where: { orderId: order.id } })).toBe(
      0,
    );
    await full
      .post(`/api/v1/orders/${order.id}/checkout${q(branchA.id)}`)
      .send({ allowPartial: true, payments: [{ method: 'CASH', amount: 40 }] })
      .expect(201);
    await full
      .post(`/api/v1/orders/${order.id}/checkout${q(branchA.id)}`)
      .send({
        payments: [
          { method: 'CASH', amount: 20 },
          { method: 'CARD', amount: 40 },
        ],
      })
      .expect(201);
    expect(await prisma.payment.count({ where: { orderId: order.id } })).toBe(
      3,
    );
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: order.id } }))
        .status,
    ).toBe('PAID');
    await full
      .post(`/api/v1/orders/${order.id}/checkout${q(branchA.id)}`)
      .send({ payments: [{ method: 'CASH', amount: 100 }] })
      .expect(400);

    const retryOrder = await createOrder(full, branchA);
    const requestId = randomUUID();
    await full
      .post(`/api/v1/orders/${retryOrder.id}/checkout${q(branchA.id)}`)
      .send({ requestId, payments: [{ method: 'CASH', amount: 100 }] })
      .expect(201);
    await full
      .post(`/api/v1/orders/${retryOrder.id}/checkout${q(branchA.id)}`)
      .send({ requestId, payments: [{ method: 'CASH', amount: 100 }] })
      .expect(201);
    expect(
      await prisma.payment.count({ where: { orderId: retryOrder.id } }),
    ).toBe(1);
  });

  it('holds a table while any bill is open and releases it after final cancellation', async () => {
    const [first, second] = await Promise.all([
      createOrder(full, branchA),
      createOrder(full, branchA),
    ]);
    await full
      .post(`/api/v1/orders/${first.id}/checkout${q(branchA.id)}`)
      .send({ payments: [{ method: 'CASH', amount: 100 }] })
      .expect(201);
    expect(
      (await prisma.table.findUniqueOrThrow({ where: { id: branchA.tableId } }))
        .status,
    ).toBe('OCCUPIED');
    await full
      .patch(`/api/v1/tables/${branchA.tableId}/status${q(branchA.id)}`)
      .send({ status: 'AVAILABLE' })
      .expect(409);
    await full
      .post(`/api/v1/orders/${second.id}/cancel${q(branchA.id)}`)
      .send({ reason: 'Guest left' })
      .expect(201);
    expect(
      (await prisma.table.findUniqueOrThrow({ where: { id: branchA.tableId } }))
        .status,
    ).toBe('AVAILABLE');
  });
});
