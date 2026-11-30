import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash, randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { OrdersService } from '../src/modules/orders/orders.service';
import { SettingsService } from '../src/modules/settings/settings.service';
import { PrismaService } from '../src/prisma/prisma.service';

const run = process.env.TERMINAL_CHECKOUT_CONCURRENCY_E2E === '1' ? describe : describe.skip;
const database = 'kitchnlive_settlement_concurrency';

async function waitForPostgresLockWait(prisma: PrismaService, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const rows = await prisma.$queryRaw<{ lockWaitCount: bigint }[]>`
      SELECT COUNT(*)::bigint AS "lockWaitCount"
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND usename = current_user
        AND pid <> pg_backend_pid()
        AND wait_event_type = 'Lock'
    `;
    if (rows[0]?.lockWaitCount > 0n) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error('Checkout did not wait on the enrollment lock before the bounded timeout');
}

run('terminal checkout concurrency (PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let orders: OrdersService;
  let settings: SettingsService;

  beforeAll(async () => {
    if (new URL(process.env.DATABASE_URL ?? '').pathname.replace(/^\//, '') !== database) throw new Error(`Refusing outside ${database}`);
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication(); await app.init();
    prisma = app.get(PrismaService); orders = app.get(OrdersService); settings = app.get(SettingsService);
  });
  afterAll(async () => { await app?.close(); });

  async function createCashCheckoutFixture(secondDrawer = false) {
    const owner = await prisma.user.findFirstOrThrow({ where: { email: 'owner@demo.local' } });
    const branchId = 'demo-branch';
    const suffix = randomUUID().slice(0, 8);
    const drawerA = await prisma.cashDrawer.create({ data: { branchId, name: `terminal-config-a-${suffix}` } });
    const shiftA = await prisma.cashShift.create({ data: { branchId, drawerId: drawerA.id, openingFloat: 0, openedById: owner.id } });
    const drawerB = secondDrawer
      ? await prisma.cashDrawer.create({ data: { branchId, name: `terminal-config-b-${suffix}` } })
      : undefined;
    const shiftB = drawerB
      ? await prisma.cashShift.create({ data: { branchId, drawerId: drawerB.id, openingFloat: 0, openedById: owner.id } })
      : undefined;
    const terminal = await prisma.posTerminal.create({
      data: { identifier: `terminal-config-${suffix}`, displayName: 'Configuration race terminal', branchId, defaultCashDrawerId: drawerA.id },
    });
    const enrollment = await prisma.posTerminalEnrollment.create({
      data: { terminalId: terminal.id, branchId, credentialHash: createHash('sha256').update(randomUUID() + randomUUID()).digest('hex') },
    });
    const sessionToken = randomUUID() + randomUUID();
    await prisma.posTerminalSession.create({
      data: { enrollmentId: enrollment.id, tokenHash: createHash('sha256').update(sessionToken).digest('hex'), expiresAt: new Date(Date.now() + 60_000) },
    });
    const item = await prisma.menuItem.findFirstOrThrow({ where: { branchId } });
    const order = await orders.createOrder(branchId, owner.id, { type: 'TAKEAWAY', items: [{ menuItemId: item.id, quantity: 1, modifierIds: [] }] });
    return { owner, branchId, drawerA, drawerB, shiftA, shiftB, terminal, sessionToken, order };
  }

  it('commits a checkout holding the enrollment lock before revocation can complete', async () => {
    const owner = await prisma.user.findFirstOrThrow({ where: { email: 'owner@demo.local' } });
    const branchId = 'demo-branch'; const suffix = randomUUID().slice(0, 8);
    const drawer = await prisma.cashDrawer.create({ data: { branchId, name: `terminal-race-${suffix}` } });
    const shift = await prisma.cashShift.create({ data: { branchId, drawerId: drawer.id, openingFloat: 0, openedById: owner.id } });
    const terminal = await prisma.posTerminal.create({ data: { identifier: `terminal-race-${suffix}`, displayName: 'Race terminal', branchId, defaultCashDrawerId: drawer.id } });
    const credential = randomUUID() + randomUUID(); const credentialHash = createHash('sha256').update(credential).digest('hex');
    const enrollment = await prisma.posTerminalEnrollment.create({ data: { terminalId: terminal.id, branchId, credentialHash } });
    const sessionToken = randomUUID() + randomUUID();
    await prisma.posTerminalSession.create({ data: { enrollmentId: enrollment.id, tokenHash: createHash('sha256').update(sessionToken).digest('hex'), expiresAt: new Date(Date.now() + 60_000) } });
    const item = await prisma.menuItem.findFirstOrThrow({ where: { branchId } });
    const order = await orders.createOrder(branchId, owner.id, { type: 'TAKEAWAY', items: [{ menuItemId: item.id, quantity: 1, modifierIds: [] }] });
    let locked!: () => void; let release!: () => void;
    const lockedPromise = new Promise<void>((resolve) => { locked = resolve; });
    const releasePromise = new Promise<void>((resolve) => { release = resolve; });
    const original = settings.resolveTerminalSessionInTransaction.bind(settings);
    const spy = jest.spyOn(settings, 'resolveTerminalSessionInTransaction').mockImplementation(async (...args) => {
      const resolved = await original(...args); locked(); await releasePromise; return resolved;
    });
    const checkout = orders.checkout(branchId, order.id, owner.id, { payments: [{ method: 'CASH', amount: Number(order.totalAmount) }] }, false, sessionToken);
    await lockedPromise;
    let revocationDone = false;
    const revoke = prisma.posTerminalEnrollment.update({ where: { id: enrollment.id }, data: { revokedAt: new Date() } }).then(() => { revocationDone = true; });
    await Promise.resolve(); await Promise.resolve();
    expect(revocationDone).toBe(false);
    release(); await checkout; await revoke; spy.mockRestore();
    const payments = await prisma.payment.findMany({ where: { orderId: order.id } });
    expect(payments).toHaveLength(1); expect(payments[0].cashShiftId).toBe(shift.id);
    await expect(orders.checkout(branchId, order.id, owner.id, { payments: [{ method: 'CASH', amount: 1 }] }, false, sessionToken)).rejects.toThrow();
  }, 20_000);

  it('rejects checkout when enrollment revocation commits before enrollment validation can continue', async () => {
    const owner = await prisma.user.findFirstOrThrow({ where: { email: 'owner@demo.local' } });
    const branchId = 'demo-branch'; const suffix = randomUUID().slice(0, 8);
    const drawer = await prisma.cashDrawer.create({ data: { branchId, name: `terminal-revoke-wins-${suffix}` } });
    await prisma.cashShift.create({ data: { branchId, drawerId: drawer.id, openingFloat: 0, openedById: owner.id } });
    const terminal = await prisma.posTerminal.create({ data: { identifier: `terminal-revoke-wins-${suffix}`, displayName: 'Revocation wins terminal', branchId, defaultCashDrawerId: drawer.id } });
    const credentialHash = createHash('sha256').update(randomUUID() + randomUUID()).digest('hex');
    const enrollment = await prisma.posTerminalEnrollment.create({ data: { terminalId: terminal.id, branchId, credentialHash } });
    const sessionToken = randomUUID() + randomUUID();
    await prisma.posTerminalSession.create({ data: { enrollmentId: enrollment.id, tokenHash: createHash('sha256').update(sessionToken).digest('hex'), expiresAt: new Date(Date.now() + 60_000) } });
    const item = await prisma.menuItem.findFirstOrThrow({ where: { branchId } });
    const order = await orders.createOrder(branchId, owner.id, { type: 'TAKEAWAY', items: [{ menuItemId: item.id, quantity: 1, modifierIds: [] }] });

    let releaseRevocation: (() => void) | undefined;
    const revocationLocked = new Promise<void>((resolve) => {
      const release = () => resolve();
      releaseRevocation = release;
    });
    let signalRevocationLocked!: () => void;
    const revocationHasLock = new Promise<void>((resolve) => { signalRevocationLocked = resolve; });
    let resolverEntered!: () => void;
    const checkoutStartedResolving = new Promise<void>((resolve) => { resolverEntered = resolve; });
    const original = settings.resolveTerminalSessionInTransaction.bind(settings);
    const spy = jest.spyOn(settings, 'resolveTerminalSessionInTransaction').mockImplementation(async (...args) => {
      resolverEntered();
      return original(...args);
    });
    const revocation = prisma.$transaction(async (tx) => {
      await tx.posTerminalEnrollment.update({ where: { id: enrollment.id }, data: { revokedAt: new Date() } });
      signalRevocationLocked();
      await revocationLocked;
    }, { timeout: 10_000 });

    try {
      await revocationHasLock;
      const checkout = orders.checkout(branchId, order.id, owner.id, { payments: [{ method: 'CASH', amount: Number(order.totalAmount) }] }, false, sessionToken);
      await checkoutStartedResolving;
      await waitForPostgresLockWait(prisma);

      releaseRevocation?.();
      await revocation;
      await expect(checkout).rejects.toThrow('Workstation session not available');

      const payments = await prisma.payment.findMany({ where: { orderId: order.id } });
      expect(payments).toHaveLength(0);
      expect(await prisma.cashShift.count({ where: { drawerId: drawer.id } })).toBe(1);
    } finally {
      releaseRevocation?.();
      await revocation.catch(() => undefined);
      spy.mockRestore();
    }
  }, 20_000);

  it('rejects checkout when terminal deactivation commits before terminal validation can continue', async () => {
    const fixture = await createCashCheckoutFixture();
    let releaseDeactivation: (() => void) | undefined;
    const deactivationRelease = new Promise<void>((resolve) => { releaseDeactivation = resolve; });
    let signalDeactivationLocked!: () => void;
    const deactivationHasLock = new Promise<void>((resolve) => { signalDeactivationLocked = resolve; });
    let signalCheckoutStarted!: () => void;
    const checkoutStarted = new Promise<void>((resolve) => { signalCheckoutStarted = resolve; });
    const original = settings.resolveTerminalSessionInTransaction.bind(settings);
    const spy = jest.spyOn(settings, 'resolveTerminalSessionInTransaction').mockImplementation(async (...args) => {
      signalCheckoutStarted();
      return original(...args);
    });
    const deactivation = prisma.$transaction(async (tx) => {
      await tx.posTerminal.update({ where: { id: fixture.terminal.id }, data: { isActive: false } });
      signalDeactivationLocked();
      await deactivationRelease;
    }, { timeout: 10_000 });

    try {
      await deactivationHasLock;
      const checkout = orders.checkout(fixture.branchId, fixture.order.id, fixture.owner.id, { payments: [{ method: 'CASH', amount: Number(fixture.order.totalAmount) }] }, false, fixture.sessionToken);
      await checkoutStarted;
      await waitForPostgresLockWait(prisma);
      releaseDeactivation?.();
      await deactivation;
      await expect(checkout).rejects.toThrow('Workstation session not available');
      expect(await prisma.payment.count({ where: { orderId: fixture.order.id } })).toBe(0);
    } finally {
      releaseDeactivation?.();
      await deactivation.catch(() => undefined);
      spy.mockRestore();
    }
  }, 20_000);

  it('allows checkout that locked the terminal before deactivation, then lets deactivation complete', async () => {
    const fixture = await createCashCheckoutFixture();
    let releaseCheckout!: () => void;
    const checkoutRelease = new Promise<void>((resolve) => { releaseCheckout = resolve; });
    let signalTerminalLocked!: () => void;
    const terminalLocked = new Promise<void>((resolve) => { signalTerminalLocked = resolve; });
    const original = settings.resolveTerminalSessionInTransaction.bind(settings);
    const spy = jest.spyOn(settings, 'resolveTerminalSessionInTransaction').mockImplementation(async (...args) => {
      const terminal = await original(...args);
      signalTerminalLocked();
      await checkoutRelease;
      return terminal;
    });
    let deactivationDone = false;

    try {
      const checkout = orders.checkout(fixture.branchId, fixture.order.id, fixture.owner.id, { payments: [{ method: 'CASH', amount: Number(fixture.order.totalAmount) }] }, false, fixture.sessionToken);
      await terminalLocked;
      const deactivation = prisma.posTerminal.update({ where: { id: fixture.terminal.id }, data: { isActive: false } }).then(() => { deactivationDone = true; });
      await waitForPostgresLockWait(prisma);
      expect(deactivationDone).toBe(false);
      releaseCheckout();
      await checkout;
      await deactivation;
      const payments = await prisma.payment.findMany({ where: { orderId: fixture.order.id } });
      expect(payments).toHaveLength(1);
      expect(payments[0].cashShiftId).toBe(fixture.shiftA.id);
    } finally {
      releaseCheckout?.();
      spy.mockRestore();
    }
  }, 20_000);

  it('uses the reassigned default drawer when reassignment commits before checkout terminal validation', async () => {
    const fixture = await createCashCheckoutFixture(true);
    let releaseReassignment: (() => void) | undefined;
    const reassignmentRelease = new Promise<void>((resolve) => { releaseReassignment = resolve; });
    let signalReassignmentLocked!: () => void;
    const reassignmentHasLock = new Promise<void>((resolve) => { signalReassignmentLocked = resolve; });
    let signalCheckoutStarted!: () => void;
    const checkoutStarted = new Promise<void>((resolve) => { signalCheckoutStarted = resolve; });
    const original = settings.resolveTerminalSessionInTransaction.bind(settings);
    const spy = jest.spyOn(settings, 'resolveTerminalSessionInTransaction').mockImplementation(async (...args) => {
      signalCheckoutStarted();
      return original(...args);
    });
    const reassignment = prisma.$transaction(async (tx) => {
      await tx.posTerminal.update({ where: { id: fixture.terminal.id }, data: { defaultCashDrawerId: fixture.drawerB!.id } });
      signalReassignmentLocked();
      await reassignmentRelease;
    }, { timeout: 10_000 });

    try {
      await reassignmentHasLock;
      const checkout = orders.checkout(fixture.branchId, fixture.order.id, fixture.owner.id, { payments: [{ method: 'CASH', amount: Number(fixture.order.totalAmount) }] }, false, fixture.sessionToken);
      await checkoutStarted;
      await waitForPostgresLockWait(prisma);
      releaseReassignment?.();
      await reassignment;
      await checkout;
      const payments = await prisma.payment.findMany({ where: { orderId: fixture.order.id } });
      expect(payments).toHaveLength(1);
      expect(payments[0].cashShiftId).toBe(fixture.shiftB!.id);
    } finally {
      releaseReassignment?.();
      await reassignment.catch(() => undefined);
      spy.mockRestore();
    }
  }, 20_000);

  it('uses the previous default drawer when checkout locks the terminal before reassignment', async () => {
    const fixture = await createCashCheckoutFixture(true);
    let releaseCheckout!: () => void;
    const checkoutRelease = new Promise<void>((resolve) => { releaseCheckout = resolve; });
    let signalTerminalLocked!: () => void;
    const terminalLocked = new Promise<void>((resolve) => { signalTerminalLocked = resolve; });
    const original = settings.resolveTerminalSessionInTransaction.bind(settings);
    const spy = jest.spyOn(settings, 'resolveTerminalSessionInTransaction').mockImplementation(async (...args) => {
      const terminal = await original(...args);
      signalTerminalLocked();
      await checkoutRelease;
      return terminal;
    });
    let reassignmentDone = false;

    try {
      const checkout = orders.checkout(fixture.branchId, fixture.order.id, fixture.owner.id, { payments: [{ method: 'CASH', amount: Number(fixture.order.totalAmount) }] }, false, fixture.sessionToken);
      await terminalLocked;
      const reassignment = prisma.posTerminal.update({ where: { id: fixture.terminal.id }, data: { defaultCashDrawerId: fixture.drawerB!.id } }).then(() => { reassignmentDone = true; });
      await waitForPostgresLockWait(prisma);
      expect(reassignmentDone).toBe(false);
      releaseCheckout();
      await checkout;
      await reassignment;
      const payments = await prisma.payment.findMany({ where: { orderId: fixture.order.id } });
      expect(payments).toHaveLength(1);
      expect(payments[0].cashShiftId).toBe(fixture.shiftA.id);
    } finally {
      releaseCheckout?.();
      spy.mockRestore();
    }
  }, 20_000);
});
