import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TableStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { OrdersService } from '../src/modules/orders/orders.service';
import { PrismaService } from '../src/prisma/prisma.service';

const run =
  process.env.ORDER_LIFECYCLE_CONCURRENCY_E2E === '1'
    ? describe
    : describe.skip;
const testDatabase = 'kitchnlive_settlement_concurrency';
const branchId = 'demo-branch';
const tag = `order-lifecycle-concurrency-${randomUUID().slice(0, 8)}`;

run('order lifecycle concurrency (PostgreSQL integration)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let orders: OrdersService;
  let ownerId: string;
  let menuItemId: string;
  let floorId: string;
  const tableIds: string[] = [];
  const orderIds: string[] = [];

  const createTable = async () => {
    const table = await prisma.table.create({
      data: { floorId, number: `${tag}-${tableIds.length + 1}`, capacity: 4 },
    });
    tableIds.push(table.id);
    return table.id;
  };

  const createOrder = async (tableId: string, quantity = 1) => {
    const order = await orders.createOrder(branchId, ownerId, {
      type: 'DINE_IN',
      tableId,
      items: [{ menuItemId, quantity, modifierIds: [] }],
    });
    orderIds.push(order.id);
    return order;
  };

  const addRound = (orderId: string) =>
    orders.addItems(branchId, orderId, [
      { menuItemId, quantity: 1, modifierIds: [] },
    ]);

  beforeAll(async () => {
    const databaseName = new URL(
      process.env.DATABASE_URL ?? '',
    ).pathname.replace(/^\//, '');
    if (databaseName !== testDatabase) {
      throw new Error(
        `Refusing order lifecycle concurrency tests outside ${testDatabase}; received ${databaseName || 'no database'}`,
      );
    }

    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    orders = app.get(OrdersService);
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

  it('serializes simultaneous partial payments without overpayment', async () => {
    const order = await createOrder(await createTable());
    const amount = Math.round(Number(order.totalAmount) * 60) / 100;
    const attempts = await Promise.allSettled([
      orders.checkout(branchId, order.id, ownerId, {
        allowPartial: true,
        payments: [{ method: 'CARD', amount }],
      }),
      orders.checkout(branchId, order.id, ownerId, {
        allowPartial: true,
        payments: [{ method: 'CARD', amount }],
      }),
    ]);

    const persisted = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { payments: true },
    });
    const paid = persisted.payments.reduce(
      (sum, payment) => sum + Number(payment.amount),
      0,
    );
    expect(attempts.map((attempt) => attempt.status)).toContain('fulfilled');
    expect(paid).toBeLessThanOrEqual(Number(persisted.totalAmount));
    expect(persisted.status).toBe('OPEN');
    expect(persisted.payments).toHaveLength(1);
  });

  it('preserves every concurrent add-round in the persisted total', async () => {
    const order = await createOrder(await createTable());
    await Promise.all([addRound(order.id), addRound(order.id)]);

    const persisted = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { items: true },
    });
    const itemTotal = persisted.items.reduce(
      (sum, item) => sum + Number(item.lineTotal),
      0,
    );
    expect(persisted.items).toHaveLength(3);
    expect(Number(persisted.totalAmount)).toBe(itemTotal);
  });

  it('either settles the current add-round or rejects it without a post-payment item', async () => {
    const order = await createOrder(await createTable());
    const attempts = await Promise.allSettled([
      addRound(order.id),
      orders.checkout(branchId, order.id, ownerId, {
        payments: [{ method: 'CASH', amount: Number(order.totalAmount) }],
      }),
    ]);
    const persisted = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { items: true, payments: true },
    });
    const itemTotal = persisted.items.reduce(
      (sum, item) => sum + Number(item.lineTotal),
      0,
    );
    const paid = persisted.payments.reduce(
      (sum, payment) => sum + Number(payment.amount),
      0,
    );
    expect(attempts.some((attempt) => attempt.status === 'fulfilled')).toBe(
      true,
    );
    expect(Number(persisted.totalAmount)).toBe(itemTotal);
    if (persisted.status === 'PAID') expect(paid).toBe(itemTotal);
  });

  it('keeps totals and payments consistent when quantity reduction races checkout', async () => {
    const order = await createOrder(await createTable(), 2);
    const item = await prisma.orderItem.findFirstOrThrow({
      where: { orderId: order.id },
    });
    await Promise.allSettled([
      orders.updateOrderItem(branchId, order.id, item.id, ownerId, {
        quantity: 1,
      }),
      orders.checkout(branchId, order.id, ownerId, {
        payments: [{ method: 'CASH', amount: Number(order.totalAmount) }],
      }),
    ]);

    const persisted = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { items: true, payments: true },
    });
    const itemTotal = persisted.items.reduce(
      (sum, line) => sum + Number(line.lineTotal),
      0,
    );
    const paid = persisted.payments.reduce(
      (sum, payment) => sum + Number(payment.amount),
      0,
    );
    expect(Number(persisted.totalAmount)).toBe(itemTotal);
    if (persisted.status === 'PAID') expect(paid).toBe(itemTotal);
  });

  it('keeps totals and payments consistent when removal races checkout', async () => {
    const order = await createOrder(await createTable());
    await addRound(order.id);
    const item = await prisma.orderItem.findFirstOrThrow({
      where: { orderId: order.id },
    });
    await Promise.allSettled([
      orders.removeOrderItem(
        branchId,
        order.id,
        item.id,
        ownerId,
        'Concurrency test',
      ),
      orders.checkout(branchId, order.id, ownerId, {
        payments: [{ method: 'CASH', amount: Number(order.totalAmount) }],
      }),
    ]);

    const persisted = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { items: true, payments: true },
    });
    const itemTotal = persisted.items.reduce(
      (sum, line) => sum + Number(line.lineTotal),
      0,
    );
    const paid = persisted.payments.reduce(
      (sum, payment) => sum + Number(payment.amount),
      0,
    );
    expect(Number(persisted.totalAmount)).toBe(itemTotal);
    if (persisted.status === 'PAID') expect(paid).toBe(itemTotal);
  });

  it('prevents item mutation after cancellation in a concurrent request', async () => {
    const tableId = await createTable();
    const order = await createOrder(tableId, 2);
    const item = await prisma.orderItem.findFirstOrThrow({
      where: { orderId: order.id },
    });
    await Promise.allSettled([
      orders.updateOrderItem(branchId, order.id, item.id, ownerId, {
        quantity: 1,
      }),
      orders.cancelOrder(branchId, order.id, ownerId, 'Concurrency test'),
    ]);

    const [persisted, table] = await Promise.all([
      prisma.order.findUniqueOrThrow({ where: { id: order.id } }),
      prisma.table.findUniqueOrThrow({ where: { id: tableId } }),
    ]);
    expect(persisted.status).toBe('CANCELLED');
    expect(table.status).toBe(TableStatus.AVAILABLE);
  });

  it('leaves one consistent terminal state when checkout and cancellation race', async () => {
    const tableId = await createTable();
    const order = await createOrder(tableId);
    await Promise.allSettled([
      orders.checkout(branchId, order.id, ownerId, {
        payments: [{ method: 'CASH', amount: Number(order.totalAmount) }],
      }),
      orders.cancelOrder(branchId, order.id, ownerId, 'Concurrency test'),
    ]);

    const [persisted, table, payments] = await Promise.all([
      prisma.order.findUniqueOrThrow({ where: { id: order.id } }),
      prisma.table.findUniqueOrThrow({ where: { id: tableId } }),
      prisma.payment.findMany({ where: { orderId: order.id } }),
    ]);
    expect(['PAID', 'CANCELLED']).toContain(persisted.status);
    expect(table.status).toBe(TableStatus.AVAILABLE);
    expect(payments).toHaveLength(persisted.status === 'PAID' ? 1 : 0);
  });

  it('does not move a table assignment after concurrent checkout', async () => {
    const sourceTableId = await createTable();
    const targetTableId = await createTable();
    const order = await createOrder(sourceTableId);

    await Promise.allSettled([
      orders.updateOrder(branchId, order.id, ownerId, {
        tableId: targetTableId,
      }),
      orders.checkout(branchId, order.id, ownerId, {
        payments: [{ method: 'CASH', amount: Number(order.totalAmount) }],
      }),
    ]);

    const [persisted, source, target] = await Promise.all([
      prisma.order.findUniqueOrThrow({ where: { id: order.id } }),
      prisma.table.findUniqueOrThrow({ where: { id: sourceTableId } }),
      prisma.table.findUniqueOrThrow({ where: { id: targetTableId } }),
    ]);
    expect(['OPEN', 'PAID']).toContain(persisted.status);
    if (persisted.status === 'PAID') {
      expect([source.status, target.status]).toEqual([
        TableStatus.AVAILABLE,
        TableStatus.AVAILABLE,
      ]);
    }
  });

  it('serializes reversed merge requests without splitting item ownership', async () => {
    const left = await createOrder(await createTable());
    const right = await createOrder(await createTable());
    await Promise.allSettled([
      orders.mergeOrders(branchId, left.id, right.id),
      orders.mergeOrders(branchId, right.id, left.id),
    ]);

    const persisted = await prisma.order.findMany({
      where: { id: { in: [left.id, right.id] } },
      include: { items: true, payments: true },
    });
    const open = persisted.filter((order) => order.status === 'OPEN');
    const cancelled = persisted.filter((order) => order.status === 'CANCELLED');
    expect(open).toHaveLength(1);
    expect(cancelled).toHaveLength(1);
    expect(open[0].items).toHaveLength(2);
    expect(cancelled[0].items).toHaveLength(0);
    expect(open[0].payments).toHaveLength(0);
  });

  it('never rejects a KOT into a settled order when rejection races checkout', async () => {
    const tableId = await createTable();
    const order = await createOrder(tableId);
    const kot = await prisma.kot.findFirstOrThrow({
      where: { orderId: order.id },
    });

    await Promise.allSettled([
      orders.rejectKot(branchId, kot.id, ownerId, {
        reason: 'Concurrency test',
        mayRejectStarted: true,
      }),
      orders.checkout(branchId, order.id, ownerId, {
        payments: [{ method: 'CASH', amount: Number(order.totalAmount) }],
      }),
    ]);

    const [persisted, persistedKot, payments, table] = await Promise.all([
      prisma.order.findUniqueOrThrow({ where: { id: order.id } }),
      prisma.kot.findUniqueOrThrow({ where: { id: kot.id } }),
      prisma.payment.findMany({ where: { orderId: order.id } }),
      prisma.table.findUniqueOrThrow({ where: { id: tableId } }),
    ]);
    expect(['PAID', 'CANCELLED']).toContain(persisted.status);
    expect(persistedKot.status).toBe(
      persisted.status === 'PAID' ? kot.status : 'REJECTED',
    );
    expect(payments).toHaveLength(persisted.status === 'PAID' ? 1 : 0);
    expect(table.status).toBe(TableStatus.AVAILABLE);
  });
});
