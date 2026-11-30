import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { AuditService } from '../src/audit/audit.service';
import { FiscalDocumentsService } from '../src/modules/orders/fiscal-documents.service';
import { OrderAdjustmentsService } from '../src/modules/orders/order-adjustments.service';
import { OrdersService } from '../src/modules/orders/orders.service';
import { PrismaService } from '../src/prisma/prisma.service';

const run =
  process.env.ORDER_ADJUSTMENTS_E2E === '1' ? describe : describe.skip;
const database = 'kitchnlive_settlement_concurrency';
const tag = `order-adjustments-${randomUUID().slice(0, 8)}`;

run('order adjustment persistence (PostgreSQL integration)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adjustments: OrderAdjustmentsService;
  let orders: OrdersService;
  let fiscalDocuments: FiscalDocumentsService;
  let audit: AuditService;
  let ownerId: string;
  let branchId: string;
  let profileId: string;
  let menuItemId: string;
  let cashDrawerId: string;
  const orderIds: string[] = [];
  const fiscalDocumentIds: string[] = [];

  const createOrder = async (withContext = true) => {
    const order = await prisma.order.create({
      data: {
        branchId,
        createdById: ownerId,
        orderNumber: `${tag}-${orderIds.length}`,
        type: 'TAKEAWAY',
        subtotal: 3,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: 3,
      },
    });
    orderIds.push(order.id);
    const items = await Promise.all(
      [100, 200].map((lineTotal, index) =>
        prisma.orderItem.create({
          data: {
            orderId: order.id,
            menuItemId,
            nameSnapshot: `Line ${index}`,
            unitPriceSnapshot: lineTotal / 100,
            taxRateSnapshot: index ? 0 : 10,
            quantity: 1,
            lineTotal: lineTotal / 100,
          },
        }),
      ),
    );
    if (withContext)
      await prisma.orderFinancialContext.create({
        data: {
          orderId: order.id,
          taxProfileVersionId: profileId,
          currency: 'AUD',
          locale: 'en-AU',
          timezone: 'Australia/Sydney',
          taxRegime: 'AU_GST',
          taxMode: 'INCLUSIVE',
          profileSnapshot: { version: 1 },
        },
      });
    return { order, items };
  };
  const dto = (ids: string[], requestId = `${tag}-request`) => ({
    scope: 'ORDER' as const,
    requestedDiscountMinor: 100,
    eligibleOrderItemIds: ids,
    reason: '  manager   discount ',
    requestId,
  });
  const discountedOrder = async (suffix: string) => {
    const order = await prisma.order.create({
      data: {
        branchId,
        createdById: ownerId,
        orderNumber: `${tag}-${suffix}`,
        type: 'TAKEAWAY',
        subtotal: 100,
        discountAmount: 0,
        taxAmount: 9.09,
        totalAmount: 100,
      },
    });
    orderIds.push(order.id);
    const item = await prisma.orderItem.create({
      data: {
        orderId: order.id,
        menuItemId,
        nameSnapshot: suffix,
        unitPriceSnapshot: 100,
        taxRateSnapshot: 10,
        quantity: 1,
        lineTotal: 100,
      },
    });
    await prisma.orderFinancialContext.create({
      data: {
        orderId: order.id,
        taxProfileVersionId: profileId,
        currency: 'AUD',
        locale: 'en-AU',
        timezone: 'Australia/Sydney',
        taxRegime: 'AU_GST',
        taxMode: 'INCLUSIVE',
        profileSnapshot: {},
      },
    });
    const adjustment = await adjustments.createDiscount(
      branchId,
      order.id,
      ownerId,
      {
        ...dto([item.id], `${tag}-${suffix}-discount`),
        requestedDiscountMinor: 2000,
      },
    );
    return {
      order,
      adjustment,
      snapshot: structuredClone(adjustment.allocationSnapshot),
    };
  };

  beforeAll(async () => {
    if (
      new URL(process.env.DATABASE_URL ?? '').pathname.replace(/^\//, '') !==
      database
    )
      throw new Error(`Refusing outside ${database}`);
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    adjustments = app.get(OrderAdjustmentsService);
    orders = app.get(OrdersService);
    fiscalDocuments = app.get(FiscalDocumentsService);
    audit = app.get(AuditService);
    const owner = await prisma.user.findFirstOrThrow({
      where: { email: 'owner@demo.local' },
    });
    ownerId = owner.id;
    const branch = await prisma.branch.create({
      data: { restaurantId: owner.restaurantId, name: tag },
    });
    branchId = branch.id;
    const cashDrawer = await prisma.cashDrawer.create({ data: { branchId, name: `${tag}-drawer` } });
    cashDrawerId = cashDrawer.id;
    await prisma.cashShift.create({ data: { branchId, drawerId: cashDrawerId, openingFloat: 0, openedById: ownerId } });
    const profile = await prisma.branchTaxProfileVersion.create({
      data: {
        branchId,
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
    profileId = profile.id;
    menuItemId = (
      await prisma.menuItem.findFirstOrThrow({
        where: { isActive: true },
        select: { id: true },
      })
    ).id;
  });
  afterAll(async () => {
    // Issued fiscal records are intentionally immutable for the ordinary
    // application role, including DELETE. These uniquely tagged fixtures are
    // retained only in the disposable PostgreSQL integration database.
    await app.close();
  });

  it('persists deterministic allocations, frozen eligibility and replay', async () => {
    const { order, items } = await createOrder();
    const input = dto(items.map((x) => x.id));
    const first = await adjustments.createDiscount(
      branchId,
      order.id,
      ownerId,
      input,
    );
    const replay = await adjustments.createDiscount(
      branchId,
      order.id,
      ownerId,
      input,
    );
    expect(replay.id).toBe(first.id);
    const stored = await prisma.orderAdjustment.findUniqueOrThrow({
      where: { id: first.id },
    });
    expect(stored.reason).toBe('manager discount');
    expect(stored.allocationSnapshot).toMatchObject({
      version: 1,
      currency: 'AUD',
      eligibleOrderItemIds: [...items.map((x) => x.id)].sort(),
    });
    expect(
      (stored.allocationSnapshot as any).allocations
        .map((x: any) => x.discountMinor)
        .reduce((a: number, b: number) => a + b, 0),
    ).toBe(100);
    await expect(
      adjustments.createDiscount(branchId, order.id, ownerId, {
        ...input,
        requestedDiscountMinor: 99,
      }),
    ).rejects.toThrow(/different adjustment/);
  });

  it('rejects invalid eligibility, missing context, payments, terminal orders and issued documents', async () => {
    const { order, items } = await createOrder();
    await expect(
      adjustments.createDiscount(
        branchId,
        order.id,
        ownerId,
        dto([items[0].id, items[0].id], `${tag}-duplicate`),
      ),
    ).rejects.toThrow();
    await expect(
      adjustments.createDiscount(
        branchId,
        order.id,
        ownerId,
        dto(['missing'], `${tag}-missing`),
      ),
    ).rejects.toThrow();
    const legacy = await createOrder(false);
    await expect(
      adjustments.createDiscount(
        branchId,
        legacy.order.id,
        ownerId,
        dto(
          legacy.items.map((x) => x.id),
          `${tag}-legacy`,
        ),
      ),
    ).rejects.toThrow(/financial context/);
    await prisma.payment.create({
      data: {
        orderId: order.id,
        amount: 1,
        method: 'CASH',
        createdById: ownerId,
      },
    });
    await expect(
      adjustments.createDiscount(
        branchId,
        order.id,
        ownerId,
        dto(
          items.map((x) => x.id),
          `${tag}-payment`,
        ),
      ),
    ).rejects.toThrow(/payments/);
  });

  it('uses remaining line capacity and serializes conflicting retries', async () => {
    const { order, items } = await createOrder();
    await adjustments.createDiscount(branchId, order.id, ownerId, {
      ...dto([items[0].id], `${tag}-first`),
      requestedDiscountMinor: 100,
    });
    await expect(
      adjustments.createDiscount(branchId, order.id, ownerId, {
        ...dto([items[0].id], `${tag}-over`),
        requestedDiscountMinor: 1,
      }),
    ).rejects.toThrow(/exceeds/);
    const same = dto(
      items.map((x) => x.id),
      `${tag}-concurrent`,
    );
    const results = await Promise.allSettled([
      adjustments.createDiscount(branchId, order.id, ownerId, same),
      adjustments.createDiscount(branchId, order.id, ownerId, {
        ...same,
        requestedDiscountMinor: 1,
      }),
    ]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(
      await prisma.orderAdjustment.count({
        where: { orderId: order.id, requestId: same.requestId },
      }),
    ).toBe(1);
  });

  it('returns one persisted adjustment to concurrent identical requests', async () => {
    const { order, items } = await createOrder();
    const input = dto(
      items.map((item) => item.id),
      `${tag}-same-concurrent`,
    );
    const results = await Promise.all([
      adjustments.createDiscount(branchId, order.id, ownerId, input),
      adjustments.createDiscount(branchId, order.id, ownerId, input),
    ]);
    expect(results[0].id).toBe(results[1].id);
    expect(
      await prisma.orderAdjustment.count({ where: { orderId: order.id } }),
    ).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { entityId: results[0].id, action: 'order.adjustment_created' },
      }),
    ).toBe(1);
  });

  it('rejects cross-order eligibility, terminal orders, and issued documents without changing totals', async () => {
    const first = await createOrder();
    const second = await createOrder();
    const before = await prisma.order.findUniqueOrThrow({
      where: { id: first.order.id },
    });
    await expect(
      adjustments.createDiscount(
        branchId,
        first.order.id,
        ownerId,
        dto([second.items[0].id], `${tag}-cross`),
      ),
    ).rejects.toThrow(/belong/);
    await prisma.order.update({
      where: { id: first.order.id },
      data: { status: 'CANCELLED' },
    });
    await expect(
      adjustments.createDiscount(
        branchId,
        first.order.id,
        ownerId,
        dto(
          first.items.map((x) => x.id),
          `${tag}-cancelled`,
        ),
      ),
    ).rejects.toThrow(/open/);
    const paid = await createOrder();
    await prisma.order.update({
      where: { id: paid.order.id },
      data: { status: 'PAID' },
    });
    await expect(
      adjustments.createDiscount(
        branchId,
        paid.order.id,
        ownerId,
        dto(
          paid.items.map((x) => x.id),
          `${tag}-paid`,
        ),
      ),
    ).rejects.toThrow(/open/);
    const fiscal = await createOrder();
    const document = await prisma.fiscalDocument.create({
      data: {
        branchId,
        orderId: fiscal.order.id,
        taxProfileVersionId: profileId,
        kind: 'PRIMARY_SALE',
        currency: 'AUD',
        locale: 'en-AU',
        timezone: 'Australia/Sydney',
        taxRegime: 'AU_GST',
        subtotalAmount: 3,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: 3,
        headerSnapshot: {},
        issuedAt: new Date(),
      },
    });
    fiscalDocumentIds.push(document.id);
    await expect(
      adjustments.createDiscount(
        branchId,
        fiscal.order.id,
        ownerId,
        dto(
          fiscal.items.map((x) => x.id),
          `${tag}-issued`,
        ),
      ),
    ).rejects.toThrow(/issued fiscal/);
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: first.order.id } }))
        .totalAmount,
    ).toEqual(before.totalAmount);
    expect(
      await prisma.payment.count({ where: { orderId: first.order.id } }),
    ).toBe(0);
  });

  it('rolls back adjustment persistence when audit insertion fails', async () => {
    const { order, items } = await createOrder();
    const spy = jest
      .spyOn(audit, 'record')
      .mockRejectedValueOnce(new Error('forced audit failure'));
    await expect(
      adjustments.createDiscount(
        branchId,
        order.id,
        ownerId,
        dto(
          items.map((x) => x.id),
          `${tag}-audit`,
        ),
      ),
    ).rejects.toThrow('forced audit failure');
    expect(
      await prisma.orderAdjustment.count({ where: { orderId: order.id } }),
    ).toBe(0);
    spy.mockRestore();
  });

  it('settles a $100 tax-inclusive order at its frozen $80 discounted payable amount', async () => {
    const order = await prisma.order.create({
      data: {
        branchId,
        createdById: ownerId,
        orderNumber: `${tag}-checkout`,
        type: 'TAKEAWAY',
        subtotal: 100,
        discountAmount: 0,
        taxAmount: 9.09,
        totalAmount: 100,
      },
    });
    orderIds.push(order.id);
    const item = await prisma.orderItem.create({
      data: {
        orderId: order.id,
        menuItemId,
        nameSnapshot: 'Checkout line',
        unitPriceSnapshot: 100,
        taxRateSnapshot: 10,
        quantity: 1,
        lineTotal: 100,
      },
    });
    await prisma.orderFinancialContext.create({
      data: {
        orderId: order.id,
        taxProfileVersionId: profileId,
        currency: 'AUD',
        locale: 'en-AU',
        timezone: 'Australia/Sydney',
        taxRegime: 'AU_GST',
        taxMode: 'INCLUSIVE',
        profileSnapshot: { version: 1 },
      },
    });
    const adjustment = await adjustments.createDiscount(
      branchId,
      order.id,
      ownerId,
      {
        ...dto([item.id], `${tag}-checkout-discount`),
        requestedDiscountMinor: 2000,
      },
    );
    const snapshotBefore = structuredClone(adjustment.allocationSnapshot);
    await orders.checkout(branchId, order.id, ownerId, {
      payments: [{ method: 'CARD', amount: 80 }],
      requestId: `${tag}-checkout-payment`,
    });
    const persisted = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: {
        payments: true,
        adjustments: true,
        fiscalDocuments: { include: { lines: true } },
      },
    });
    expect(persisted.status).toBe('PAID');
    expect(persisted.payments).toHaveLength(1);
    expect(persisted.payments[0].amount.toString()).toBe('80');
    expect(persisted.totalAmount.toString()).toBe('80');
    expect(persisted.taxAmount.toString()).toBe('7.27');
    expect(persisted.fiscalDocuments).toHaveLength(1);
    expect(persisted.fiscalDocuments[0].kind).toBe('PRIMARY_SALE');
    expect(persisted.fiscalDocuments[0].status).toBe('ISSUED');
    expect(persisted.fiscalDocuments[0].taxProfileVersionId).toBe(profileId);
    expect(persisted.fiscalDocuments[0].subtotalAmount.toString()).toBe('100');
    expect(persisted.fiscalDocuments[0].discountAmount.toString()).toBe('20');
    expect(persisted.fiscalDocuments[0].taxAmount.toString()).toBe('7.27');
    expect(persisted.fiscalDocuments[0].totalAmount.toString()).toBe('80');
    expect(persisted.fiscalDocuments[0].lines).toHaveLength(1);
    expect(persisted.fiscalDocuments[0].lines[0].sourceOrderItemId).toBe(item.id);
    expect(persisted.fiscalDocuments[0].lines[0].grossAmount.toString()).toBe('80');
    expect(persisted.fiscalDocuments[0].lines[0].netAmount.toString()).toBe('72.73');
    expect(persisted.fiscalDocuments[0].lines[0].taxAmount.toString()).toBe('7.27');
    const document = persisted.fiscalDocuments[0];
    const line = document.lines[0];
    await expect(
      prisma.$executeRaw`
        UPDATE "fiscal_documents" SET "totalAmount" = 0 WHERE "id" = ${document.id}
      `,
    ).rejects.toMatchObject({ code: 'P2010', meta: { code: '55000' } });
    await expect(
      prisma.$executeRaw`
        DELETE FROM "fiscal_documents" WHERE "id" = ${document.id}
      `,
    ).rejects.toMatchObject({ code: 'P2010', meta: { code: '55000' } });
    await expect(
      prisma.$executeRaw`
        UPDATE "fiscal_document_lines" SET "grossAmount" = 0 WHERE "id" = ${line.id}
      `,
    ).rejects.toMatchObject({ code: 'P2010', meta: { code: '55000' } });
    await expect(
      prisma.$executeRaw`
        DELETE FROM "fiscal_document_lines" WHERE "id" = ${line.id}
      `,
    ).rejects.toMatchObject({ code: 'P2010', meta: { code: '55000' } });
    await expect(
      prisma.$executeRaw`
        INSERT INTO "fiscal_document_lines" (
          "id", "fiscalDocumentId", "lineNumber", "nameSnapshot", "quantity",
          "unitPrice", "taxTreatment", "taxRate", "netAmount", "taxAmount", "grossAmount"
        ) VALUES (
          ${`${tag}-late-line`}, ${document.id}, 99, 'late line', 1,
          0, 'GST_FREE', 0, 0, 0, 0
        )
      `,
    ).rejects.toMatchObject({ code: 'P2010', meta: { code: '55000' } });
    const listed = await fiscalDocuments.listForOrder(branchId, order.id);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: document.id,
      totalAmount: '80',
      headerSnapshot: expect.any(Object),
      paymentSnapshot: expect.any(Object),
    });
    const fetched = await fiscalDocuments.getForOrder(
      branchId,
      order.id,
      document.id,
    );
    expect(fetched.lines[0]).toMatchObject({
      sourceOrderItemId: item.id,
      grossAmount: '80',
      taxAmount: '7.27',
    });
    expect(fetched.headerSnapshot).toMatchObject({
      version: 1,
      issuer: {
        branchName: tag,
        orderNumber: order.orderNumber,
      },
    });
    await expect(
      fiscalDocuments.getForOrder('another-branch', order.id, document.id),
    ).rejects.toThrow('Order not found');
    expect(persisted.adjustments).toHaveLength(1);
    expect(persisted.adjustments[0].allocationSnapshot).toEqual(snapshotBefore);
    expect(
      persisted.payments.reduce(
        (sum, payment) => sum + Number(payment.amount),
        0,
      ),
    ).toBe(80);
  });

  it('keeps a discounted order open after $30 and settles it exactly at $80', async () => {
    const order = await prisma.order.create({
      data: {
        branchId,
        createdById: ownerId,
        orderNumber: `${tag}-partial`,
        type: 'TAKEAWAY',
        subtotal: 100,
        discountAmount: 0,
        taxAmount: 9.09,
        totalAmount: 100,
      },
    });
    orderIds.push(order.id);
    const item = await prisma.orderItem.create({
      data: {
        orderId: order.id,
        menuItemId,
        nameSnapshot: 'Partial line',
        unitPriceSnapshot: 100,
        taxRateSnapshot: 10,
        quantity: 1,
        lineTotal: 100,
      },
    });
    await prisma.orderFinancialContext.create({
      data: {
        orderId: order.id,
        taxProfileVersionId: profileId,
        currency: 'AUD',
        locale: 'en-AU',
        timezone: 'Australia/Sydney',
        taxRegime: 'AU_GST',
        taxMode: 'INCLUSIVE',
        profileSnapshot: { version: 1 },
      },
    });
    const adjustment = await adjustments.createDiscount(
      branchId,
      order.id,
      ownerId,
      {
        ...dto([item.id], `${tag}-partial-discount`),
        requestedDiscountMinor: 2000,
      },
    );
    const before = structuredClone(adjustment.allocationSnapshot);
    await orders.checkout(branchId, order.id, ownerId, {
      allowPartial: true,
      payments: [{ method: 'CARD', amount: 30 }],
      requestId: `${tag}-partial-1`,
    });
    let persisted = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { payments: true },
    });
    expect(persisted.status).toBe('OPEN');
    expect(persisted.payments).toHaveLength(1);
    expect(persisted.payments[0].amount.toString()).toBe('30');
    expect(Number(persisted.totalAmount) - 30).toBe(50);
    expect(await prisma.fiscalDocument.count({ where: { orderId: order.id } })).toBe(0);
    await orders.checkout(branchId, order.id, ownerId, {
      payments: [{ method: 'CASH', amount: 50 }],
      cashDrawerId,
      requestId: `${tag}-partial-2`,
    });
    const settled = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { payments: true, adjustments: true, fiscalDocuments: true },
    });
    expect(settled.status).toBe('PAID');
    expect(settled.payments).toHaveLength(2);
    expect(
      settled.payments.reduce(
        (sum, payment) => sum + Number(payment.amount),
        0,
      ),
    ).toBe(80);
    expect(settled.fiscalDocuments).toHaveLength(1);
    expect(settled.adjustments[0].allocationSnapshot).toEqual(before);
  });

  it('replays an identical payment once and rejects a conflicting replay', async () => {
    const { order, snapshot } = await discountedOrder('replay');
    const requestId = `${tag}-replay-payment`;
    await orders.checkout(branchId, order.id, ownerId, {
      payments: [{ method: 'CARD', amount: 80 }],
      requestId,
    });
    await orders.checkout(branchId, order.id, ownerId, {
      payments: [{ method: 'CARD', amount: 80 }],
      requestId,
    });
    await expect(
      orders.checkout(branchId, order.id, ownerId, {
        payments: [{ method: 'CARD', amount: 79 }],
        requestId,
      }),
    ).rejects.toMatchObject({ status: 409 });
    const persisted = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { payments: true, adjustments: true },
    });
    expect(persisted.payments).toHaveLength(1);
    expect(persisted.payments[0].amount.toString()).toBe('80');
    expect(persisted.adjustments[0].allocationSnapshot).toEqual(snapshot);
  });

  it('rejects a payment replay when the tender changes', async () => {
    const { order, snapshot } = await discountedOrder('replay-tender');
    const requestId = `${tag}-replay-tender-payment`;
    await orders.checkout(branchId, order.id, ownerId, {
      payments: [{ method: 'CARD', amount: 80, reference: 'card-001' }],
      requestId,
    });
    await expect(
      orders.checkout(branchId, order.id, ownerId, {
        payments: [{ method: 'CASH', amount: 80, tendered: 80 }],
        cashDrawerId,
        requestId,
      }),
    ).rejects.toMatchObject({ status: 409 });
    const persisted = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { payments: true, adjustments: true },
    });
    expect(persisted.payments).toHaveLength(1);
    expect(persisted.payments[0].method).toBe('CARD');
    expect(persisted.payments[0].amount.toString()).toBe('80');
    expect(persisted.adjustments[0].allocationSnapshot).toEqual(snapshot);
  });

  it('rejects replay of a historical payment that has no payload hash', async () => {
    const { order, snapshot } = await discountedOrder('replay-null-hash');
    const requestId = `${tag}-replay-null-hash-payment`;
    await prisma.payment.create({
      data: {
        orderId: order.id,
        method: 'CARD',
        amount: 1,
        createdById: ownerId,
        clientRequestId: requestId,
        payloadHash: null,
      },
    });
    await expect(
      orders.checkout(branchId, order.id, ownerId, {
        payments: [{ method: 'CARD', amount: 79 }],
        requestId,
      }),
    ).rejects.toMatchObject({ status: 409 });
    const persisted = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { payments: true, adjustments: true },
    });
    expect(persisted.status).toBe('OPEN');
    expect(persisted.payments).toHaveLength(1);
    expect(persisted.payments[0].payloadHash).toBeNull();
    expect(persisted.adjustments[0].allocationSnapshot).toEqual(snapshot);
  });

  it('serializes concurrent identical payment retries into one payment', async () => {
    const { order, snapshot } = await discountedOrder('replay-concurrent-same');
    const requestId = `${tag}-replay-concurrent-same-payment`;
    const input = {
      payments: [{ method: 'CARD' as const, amount: 80 }],
      requestId,
    };
    const results = await Promise.allSettled([
      orders.checkout(branchId, order.id, ownerId, input),
      orders.checkout(branchId, order.id, ownerId, input),
    ]);
    expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
    const persisted = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { payments: true, adjustments: true },
    });
    expect(persisted.status).toBe('PAID');
    expect(persisted.payments).toHaveLength(1);
    expect(persisted.payments[0].amount.toString()).toBe('80');
    expect(persisted.payments[0].clientRequestId).toBe(requestId);
    expect(persisted.adjustments[0].allocationSnapshot).toEqual(snapshot);
    expect(await prisma.fiscalDocument.count({ where: { orderId: order.id } })).toBe(1);
  });

  it('serializes concurrent conflicting payment requests into one payment and one conflict', async () => {
    const { order, snapshot } = await discountedOrder('replay-concurrent-conflict');
    const requestId = `${tag}-replay-concurrent-conflict-payment`;
    const results = await Promise.allSettled([
      orders.checkout(branchId, order.id, ownerId, {
        allowPartial: true,
        payments: [{ method: 'CARD', amount: 60 }],
        requestId,
      }),
      orders.checkout(branchId, order.id, ownerId, {
        allowPartial: true,
        payments: [{ method: 'CASH', amount: 61 }],
        cashDrawerId,
        requestId,
      }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    expect(rejected).toMatchObject({ reason: { status: 409 } });
    const persisted = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { payments: true, adjustments: true },
    });
    expect(persisted.status).toBe('OPEN');
    expect(persisted.payments).toHaveLength(1);
    expect(['60', '61']).toContain(persisted.payments[0].amount.toString());
    expect(persisted.adjustments[0].allocationSnapshot).toEqual(snapshot);
    expect(await prisma.fiscalDocument.count({ where: { orderId: order.id } })).toBe(0);
  });

  it('rolls back final settlement when fiscal document issuance fails', async () => {
    const { order, snapshot } = await discountedOrder('fiscal-rollback');
    const spy = jest
      .spyOn(fiscalDocuments, 'issueFinalSettlement')
      .mockRejectedValueOnce(new Error('forced fiscal document failure'));
    await expect(
      orders.checkout(branchId, order.id, ownerId, {
        payments: [{ method: 'CARD', amount: 80 }],
        requestId: `${tag}-fiscal-rollback-payment`,
      }),
    ).rejects.toThrow('forced fiscal document failure');
    const persisted = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { payments: true, adjustments: true },
    });
    expect(persisted.status).toBe('OPEN');
    expect(persisted.payments).toHaveLength(0);
    expect(await prisma.fiscalDocument.count({ where: { orderId: order.id } })).toBe(0);
    expect(persisted.adjustments[0].allocationSnapshot).toEqual(snapshot);
    spy.mockRestore();
  });

  it('rejects overpayment before creating a payment and settles at $80', async () => {
    const { order, snapshot } = await discountedOrder('overpay');
    await expect(
      orders.checkout(branchId, order.id, ownerId, {
        payments: [{ method: 'CARD', amount: 80.01 }],
        requestId: `${tag}-overpay`,
      }),
    ).rejects.toThrow();
    expect(await prisma.payment.count({ where: { orderId: order.id } })).toBe(
      0,
    );
    await orders.checkout(branchId, order.id, ownerId, {
      payments: [{ method: 'CARD', amount: 80 }],
      requestId: `${tag}-exact`,
    });
    const persisted = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { payments: true, adjustments: true },
    });
    expect(persisted.status).toBe('PAID');
    expect(persisted.payments).toHaveLength(1);
    expect(persisted.adjustments[0].allocationSnapshot).toEqual(snapshot);
  });
});
