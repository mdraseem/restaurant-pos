import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TableStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { InventoryService } from '../src/modules/inventory/inventory.service';
import { OrdersService } from '../src/modules/orders/orders.service';
import { PrismaService } from '../src/prisma/prisma.service';

const run =
  process.env.SETTLEMENT_CONCURRENCY_E2E === '1' ? describe : describe.skip;
const testDatabase = 'kitchnlive_settlement_concurrency';
const branchId = 'demo-branch';
const tag = `settlement-concurrency-${randomUUID().slice(0, 8)}`;

type CreatedOrder = Awaited<ReturnType<OrdersService['createOrder']>>;

run('settlement concurrency (PostgreSQL integration)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let orders: OrdersService;
  let inventory: InventoryService;
  let ownerId: string;
  let menuItemId: string;
  let floorId: string;
  const tableIds: string[] = [];
  const orderIds: string[] = [];

  const createTable = async () => {
    const table = await prisma.table.create({
      data: {
        floorId,
        number: `${tag}-${tableIds.length + 1}`,
        capacity: 4,
      },
    });
    tableIds.push(table.id);
    return table.id;
  };

  const createOpenOrder = async (tableId: string): Promise<CreatedOrder> => {
    const order = await orders.createOrder(branchId, ownerId, {
      type: 'DINE_IN',
      tableId,
      items: [{ menuItemId, quantity: 1, modifierIds: [] }],
    });
    orderIds.push(order.id);
    return order;
  };

  const settle = (order: CreatedOrder, requestId = randomUUID()) =>
    orders.checkout(branchId, order.id, ownerId, {
      requestId,
      payments: [{ method: 'CARD', amount: Number(order.totalAmount) }],
    });

  const getTable = (id: string) =>
    prisma.table.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    const databaseName = new URL(
      process.env.DATABASE_URL ?? '',
    ).pathname.replace(/^\//, '');
    if (databaseName !== testDatabase) {
      throw new Error(
        `Refusing settlement concurrency tests outside ${testDatabase}; received ${databaseName || 'no database'}`,
      );
    }

    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    orders = app.get(OrdersService);
    inventory = app.get(InventoryService);

    const [owner, floor, menuItem] = await Promise.all([
      prisma.user.findFirstOrThrow({ where: { email: 'owner@demo.local' } }),
      prisma.floor.findFirstOrThrow({ where: { branchId } }),
      prisma.menuItem.findFirstOrThrow({ where: { branchId, isActive: true } }),
    ]);
    ownerId = owner.id;
    floorId = floor.id;
    menuItemId = menuItem.id;
  });

  afterAll(async () => {
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.table.deleteMany({ where: { id: { in: tableIds } } });
    await app.close();
  });

  it('settles two orders concurrently over separate PostgreSQL connections and releases their shared table', async () => {
    const tableId = await createTable();
    const [first, second] = await Promise.all([
      createOpenOrder(tableId),
      createOpenOrder(tableId),
    ]);
    const backendPids = new Set<number>();
    let arrivals = 0;
    let releaseBarrier: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    const deduction = jest
      .spyOn(inventory, 'deductForOrder')
      .mockImplementation(async (tx) => {
        const rows = await tx.$queryRaw<{ pid: number }[]>`
        SELECT pg_backend_pid()::int AS "pid"
      `;
        backendPids.add(rows[0].pid);
        arrivals += 1;
        if (arrivals === 2) releaseBarrier!();
        await barrier;
        return { skipped: [] };
      });

    try {
      await Promise.all([settle(first), settle(second)]);
    } finally {
      deduction.mockRestore();
    }

    const [persistedFirst, persistedSecond, table, payments] =
      await Promise.all([
        prisma.order.findUniqueOrThrow({ where: { id: first.id } }),
        prisma.order.findUniqueOrThrow({ where: { id: second.id } }),
        getTable(tableId),
        prisma.payment.findMany({
          where: { orderId: { in: [first.id, second.id] } },
        }),
      ]);
    expect(backendPids.size).toBe(2);
    expect([persistedFirst.status, persistedSecond.status]).toEqual([
      'PAID',
      'PAID',
    ]);
    expect(payments).toHaveLength(2);
    expect(table.status).toBe(TableStatus.AVAILABLE);
  });

  it('allocates unique branch-scoped daily order numbers for concurrent orders', async () => {
    const created = await Promise.all(
      Array.from({ length: 8 }, () =>
        orders.createOrder(branchId, ownerId, {
          type: 'TAKEAWAY',
          items: [{ menuItemId, quantity: 1, modifierIds: [] }],
        }),
      ),
    );
    orderIds.push(...created.map((order) => order.id));

    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const numbers = created.map((order) => order.orderNumber);
    const persisted = await prisma.order.findMany({
      where: { id: { in: created.map((order) => order.id) } },
      select: { id: true, branchId: true, orderNumber: true },
    });

    expect(numbers).toHaveLength(8);
    expect(new Set(numbers).size).toBe(8);
    expect(
      numbers.every((number) =>
        new RegExp(`^${datePart}-\\d{4,}$`).test(number),
      ),
    ).toBe(true);
    expect(persisted).toHaveLength(8);
    expect(persisted.every((order) => order.branchId === branchId)).toBe(true);
    expect(new Set(persisted.map((order) => order.orderNumber)).size).toBe(8);
  });

  it('keeps the table occupied when a second order remains unpaid', async () => {
    const tableId = await createTable();
    const first = await createOpenOrder(tableId);
    const second = await createOpenOrder(tableId);

    await settle(first);

    const [persistedFirst, persistedSecond, table] = await Promise.all([
      prisma.order.findUniqueOrThrow({ where: { id: first.id } }),
      prisma.order.findUniqueOrThrow({ where: { id: second.id } }),
      getTable(tableId),
    ]);
    expect(persistedFirst.status).toBe('PAID');
    expect(persistedSecond.status).toBe('OPEN');
    expect(table.status).toBe(TableStatus.OCCUPIED);
  });

  it('does not release a table when a concurrent settlement is rejected', async () => {
    const tableId = await createTable();
    const [valid, invalid] = await Promise.all([
      createOpenOrder(tableId),
      createOpenOrder(tableId),
    ]);

    const failed = orders.checkout(branchId, invalid.id, ownerId, {
      payments: [{ method: 'CARD', amount: Number(invalid.totalAmount) + 1 }],
    });
    const attempts = await Promise.allSettled([settle(valid), failed]);
    expect(attempts.map((attempt) => attempt.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);

    const [persistedValid, persistedInvalid, table, invalidPayments] =
      await Promise.all([
        prisma.order.findUniqueOrThrow({ where: { id: valid.id } }),
        prisma.order.findUniqueOrThrow({ where: { id: invalid.id } }),
        getTable(tableId),
        prisma.payment.count({ where: { orderId: invalid.id } }),
      ]);
    expect(persistedValid.status).toBe('PAID');
    expect(persistedInvalid.status).toBe('OPEN');
    expect(invalidPayments).toBe(0);
    expect(table.status).toBe(TableStatus.OCCUPIED);
  });

  it('settles one order while cancelling another and releases the table only after both terminal transitions', async () => {
    const tableId = await createTable();
    const [payable, cancellable] = await Promise.all([
      createOpenOrder(tableId),
      createOpenOrder(tableId),
    ]);

    await Promise.all([
      settle(payable),
      orders.cancelOrder(branchId, cancellable.id, ownerId, 'Concurrency test'),
    ]);

    const [persistedPayable, persistedCancellable, table] = await Promise.all([
      prisma.order.findUniqueOrThrow({ where: { id: payable.id } }),
      prisma.order.findUniqueOrThrow({ where: { id: cancellable.id } }),
      getTable(tableId),
    ]);
    expect(persistedPayable.status).toBe('PAID');
    expect(persistedCancellable.status).toBe('CANCELLED');
    expect(table.status).toBe(TableStatus.AVAILABLE);
  });

  it('replays a timeout retry without creating a second payment', async () => {
    const tableId = await createTable();
    const order = await createOpenOrder(tableId);
    const requestId = randomUUID();

    await settle(order, requestId);
    const replay = await settle(order, requestId);
    const payments = await prisma.payment.findMany({
      where: { orderId: order.id },
    });

    expect(replay.status).toBe('PAID');
    expect(payments).toHaveLength(1);
    expect(payments[0].clientRequestId).toBe(requestId);
  });
});
