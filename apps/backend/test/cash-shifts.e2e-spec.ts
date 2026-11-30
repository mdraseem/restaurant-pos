import { ConflictException, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { CashShiftsService } from '../src/modules/cash-shifts/cash-shifts.service';
import { OrdersService } from '../src/modules/orders/orders.service';
import { PrismaService } from '../src/prisma/prisma.service';

const run = process.env.CASH_SHIFTS_E2E === '1' ? describe : describe.skip;
const database = 'kitchnlive_settlement_concurrency';
const tag = `cash-shifts-${randomUUID().slice(0, 8)}`;

run('cash drawer shifts (PostgreSQL integration)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let cashShifts: CashShiftsService;
  let orders: OrdersService;
  let ownerId: string;
  let branchId: string;
  let otherBranchId: string;

  beforeAll(async () => {
    if (new URL(process.env.DATABASE_URL ?? '').pathname.replace(/^\//, '') !== database) throw new Error(`Refusing outside ${database}`);
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    cashShifts = app.get(CashShiftsService);
    orders = app.get(OrdersService);
    const owner = await prisma.user.findFirstOrThrow({ where: { email: 'owner@demo.local' } });
    ownerId = owner.id;
    branchId = (await prisma.branch.create({ data: { restaurantId: owner.restaurantId, name: `${tag}-branch` } })).id;
    otherBranchId = (await prisma.branch.create({ data: { restaurantId: owner.restaurantId, name: `${tag}-other` } })).id;
  });

  afterAll(async () => { await app?.close(); });

  it('serializes concurrent opening attempts for one drawer', async () => {
    const drawer = await cashShifts.createDrawer(branchId, { name: 'Front till', terminalLabel: 'POS 1' });
    const outcomes = await Promise.allSettled([
      cashShifts.open(branchId, ownerId, { drawerId: drawer.id, openingFloat: 10 }),
      cashShifts.open(branchId, ownerId, { drawerId: drawer.id, openingFloat: 10 }),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.cashShift.count({ where: { drawerId: drawer.id, status: 'OPEN' } })).toBe(1);
  });

  it('tracks cash received, change, movements, and excludes card payments from reconciliation', async () => {
    const drawer = await cashShifts.createDrawer(branchId, { name: 'Bar till' });
    const shift = await cashShifts.open(branchId, ownerId, { drawerId: drawer.id, openingFloat: 10 });
    const order = await prisma.order.create({ data: { branchId, createdById: ownerId, orderNumber: `${tag}-paid`, status: 'PAID', subtotal: 45, taxAmount: 0, totalAmount: 45 } });
    await prisma.$transaction(async (tx) => {
      const activeShiftId = await cashShifts.requireActiveForCashPayment(tx, branchId, drawer.id);
      await tx.payment.create({ data: { orderId: order.id, method: 'CASH', amount: 40, tendered: 50, changeGiven: 10, createdById: ownerId, cashShiftId: activeShiftId } });
      await tx.payment.create({ data: { orderId: order.id, method: 'CARD', amount: 5, createdById: ownerId } });
    });
    await cashShifts.addMovement(branchId, shift.id, ownerId, { type: 'PAID_IN', amount: 5, reason: 'float top-up', requestId: `${tag}-in` });
    const replay = await cashShifts.addMovement(branchId, shift.id, ownerId, { type: 'PAID_IN', amount: 5, reason: 'float top-up', requestId: `${tag}-in` });
    await cashShifts.addMovement(branchId, shift.id, ownerId, { type: 'PAID_OUT', amount: 3, reason: 'milk run', requestId: `${tag}-out` });
    await cashShifts.addMovement(branchId, shift.id, ownerId, { type: 'CASH_DROP', amount: 2, reason: 'safe drop', requestId: `${tag}-drop` });
    expect(await prisma.cashMovement.count({ where: { cashShiftId: shift.id } })).toBe(3);
    expect(replay.requestId).toBe(`${tag}-in`);
    const closed = await cashShifts.close(branchId, shift.id, ownerId, { countedCash: 50 });
    expect(closed.reconciliation.expectedMinor).toBe(5000);
    expect(closed.reconciliation.varianceMinor).toBe(0);
    const persisted = await prisma.cashShift.findUniqueOrThrow({ where: { id: shift.id }, include: { payments: true } });
    expect(persisted.status).toBe('CLOSED');
    expect(persisted.payments).toHaveLength(1);
    expect(persisted.payments[0].tendered?.toString()).toBe('50');
  });

  it('rejects closed-shift activity, cross-branch reads, and closed snapshot mutation', async () => {
    const closed = await prisma.cashShift.findFirstOrThrow({ where: { branchId, status: 'CLOSED' }, orderBy: { closedAt: 'desc' } });
    await expect(cashShifts.addMovement(branchId, closed.id, ownerId, { type: 'PAID_OUT', amount: 1, reason: 'late', requestId: `${tag}-late` })).rejects.toBeInstanceOf(ConflictException);
    await expect(cashShifts.close(branchId, closed.id, ownerId, { countedCash: 0 })).rejects.toBeInstanceOf(ConflictException);
    await expect(cashShifts.detail(otherBranchId, closed.id)).rejects.toThrow('Cash shift not found');
    await expect(prisma.$executeRaw`UPDATE "cash_shifts" SET "countedCash" = 0 WHERE "id" = ${closed.id}`).rejects.toMatchObject({ code: 'P2010', meta: { code: '55000' } });
  });

  it('serializes a committed cash posting before close and includes it in the close snapshot', async () => {
    const drawer = await cashShifts.createDrawer(branchId, { name: 'Close-race till' });
    const shift = await cashShifts.open(branchId, ownerId, { drawerId: drawer.id, openingFloat: 0 });
    const order = await prisma.order.create({ data: { branchId, createdById: ownerId, orderNumber: `${tag}-close-race`, status: 'PAID', subtotal: 20, taxAmount: 0, totalAmount: 20 } });
    let acquired!: () => void;
    let release!: () => void;
    const acquiredLock = new Promise<void>((resolve) => { acquired = resolve; });
    const releasePosting = new Promise<void>((resolve) => { release = resolve; });
    const posting = prisma.$transaction(async (tx) => {
      const shiftId = await cashShifts.requireActiveForCashPayment(tx, branchId, drawer.id);
      await tx.payment.create({ data: { orderId: order.id, method: 'CASH', amount: 20, createdById: ownerId, cashShiftId: shiftId } });
      acquired();
      await releasePosting;
    });
    await acquiredLock;
    const closing = cashShifts.close(branchId, shift.id, ownerId, { countedCash: 20 });
    release();
    await posting;
    const closed = await closing;
    expect(closed.reconciliation.expectedMinor).toBe(2000);
    expect((await prisma.cashShift.findUniqueOrThrow({ where: { id: shift.id } })).status).toBe('CLOSED');
  });

  it('rejects a cash posting after a closer has locked and closed its shift', async () => {
    const drawer = await cashShifts.createDrawer(branchId, { name: 'Already-closing till' });
    const shift = await cashShifts.open(branchId, ownerId, { drawerId: drawer.id, openingFloat: 0 });
    await cashShifts.close(branchId, shift.id, ownerId, { countedCash: 0 });
    await expect(prisma.$transaction((tx) => cashShifts.requireActiveForCashPayment(tx, branchId, drawer.id))).rejects.toBeInstanceOf(ConflictException);
    expect(await prisma.payment.count({ where: { cashShiftId: shift.id } })).toBe(0);
  });

  it('attributes a cash refund once to its open drawer shift and rejects replay after close', async () => {
    const drawer = await cashShifts.createDrawer(branchId, { name: 'Refund till' });
    const shift = await cashShifts.open(branchId, ownerId, { drawerId: drawer.id, openingFloat: 10 });
    const order = await prisma.order.create({
      data: { branchId, createdById: ownerId, orderNumber: `${tag}-refund`, status: 'PAID', subtotal: 45, taxAmount: 0, totalAmount: 45 },
    });
    await prisma.$transaction(async (tx) => {
      const shiftId = await cashShifts.requireActiveForCashPayment(tx, branchId, drawer.id);
      await tx.payment.create({ data: { orderId: order.id, method: 'CASH', amount: 45, createdById: ownerId, cashShiftId: shiftId } });
    });

    const requestId = `${tag}-cash-refund`;
    const first = await orders.refund(branchId, order.id, ownerId, {
      amount: 10,
      method: 'CASH',
      cashDrawerId: drawer.id,
      requestId,
    });
    const replay = await orders.refund(branchId, order.id, ownerId, {
      amount: 10,
      method: 'CASH',
      cashDrawerId: drawer.id,
      requestId,
    });
    expect(replay.id).toBe(first.id);
    expect(await prisma.refund.count({ where: { orderId: order.id } })).toBe(1);
    expect((await prisma.refund.findUniqueOrThrow({ where: { id: first.id } })).cashShiftId).toBe(shift.id);

    const closed = await cashShifts.close(branchId, shift.id, ownerId, { countedCash: 45 });
    expect(closed.reconciliation.expectedMinor).toBe(4500);
    await expect(orders.refund(branchId, order.id, ownerId, {
      amount: 1,
      method: 'CASH',
      cashDrawerId: drawer.id,
      requestId: `${tag}-closed-refund`,
    })).rejects.toBeInstanceOf(ConflictException);

    const nonCashOrder = await prisma.order.create({
      data: { branchId, createdById: ownerId, orderNumber: `${tag}-card-refund`, status: 'PAID', subtotal: 5, taxAmount: 0, totalAmount: 5 },
    });
    await orders.refund(branchId, nonCashOrder.id, ownerId, { amount: 5, method: 'CARD', requestId: `${tag}-card-refund` });
    expect((await prisma.refund.findFirstOrThrow({ where: { orderId: nonCashOrder.id } })).cashShiftId).toBeNull();
  });
});
