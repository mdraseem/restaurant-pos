import { randomUUID } from 'node:crypto';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { PrismaClient } from '@prisma/client';

const run = process.env.FINANCIAL_SCHEMA_E2E === '1' ? describe : describe.skip;
const testDatabase = 'kitchnlive_settlement_concurrency';
const tag = `financial-schema-${randomUUID().slice(0, 8)}`;

const expectUniqueViolation = async (operation: Promise<unknown>) => {
  try {
    await operation;
    throw new Error('Expected a unique-constraint violation');
  } catch (error) {
    expect(error).toBeInstanceOf(PrismaClientKnownRequestError);
    expect(error).toMatchObject({ code: 'P2002' });
  }
};

run('financial schema foundation (PostgreSQL integration)', () => {
  const prisma = new PrismaClient();
  let restaurantId: string;
  let ownerId: string;
  let branchId: string;
  let foreignBranchId: string;
  let profileId: string;
  const orderIds: string[] = [];
  const refundIds: string[] = [];
  const documentIds: string[] = [];

  const createOrder = async (suffix: string) => {
    const order = await prisma.order.create({
      data: {
        branchId,
        createdById: ownerId,
        orderNumber: `${tag}-${suffix}`,
        type: 'TAKEAWAY',
        subtotal: 0,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: 0,
      },
    });
    orderIds.push(order.id);
    return order;
  };

  const createDocument = async (orderId: string, args: Record<string, unknown> = {}) => {
    const document = await prisma.fiscalDocument.create({
      data: {
        branchId,
        orderId,
        taxProfileVersionId: profileId,
        kind: 'PRIMARY_SALE',
        currency: 'AUD',
        locale: 'en-AU',
        timezone: 'Australia/Sydney',
        taxRegime: 'AU_GST',
        subtotalAmount: 0,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: 0,
        headerSnapshot: { schemaVersion: 1 },
        ...args,
      },
    });
    documentIds.push(document.id);
    return document;
  };

  beforeAll(async () => {
    const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname.replace(/^\//, '');
    if (databaseName !== testDatabase) {
      throw new Error(`Refusing financial schema tests outside ${testDatabase}; received ${databaseName || 'no database'}`);
    }

    const owner = await prisma.user.findFirstOrThrow({
      where: { email: 'owner@demo.local' },
      select: { id: true, restaurantId: true },
    });
    ownerId = owner.id;
    restaurantId = owner.restaurantId;
    const branch = await prisma.branch.create({
      data: { restaurantId, name: tag },
    });
    branchId = branch.id;
    foreignBranchId = (await prisma.branch.create({ data: { restaurantId, name: `${tag}-foreign` } })).id;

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
  });

  afterAll(async () => {
    await prisma.fiscalDocument.deleteMany({ where: { id: { in: documentIds } } });
    await prisma.refund.deleteMany({ where: { id: { in: refundIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.branch.delete({ where: { id: branchId } });
    await prisma.branch.delete({ where: { id: foreignBranchId } });
    await prisma.$disconnect();
  });

  it('enforces branch profile versions and permits exactly one active profile', async () => {
    await expectUniqueViolation(
      prisma.branchTaxProfileVersion.create({
        data: {
          branchId,
          version: 1,
          country: 'AU', currency: 'AUD', locale: 'en-AU', timezone: 'Australia/Sydney',
          taxRegime: 'AU_GST', taxMode: 'INCLUSIVE', issuancePolicy: 'ON_FINAL_SETTLEMENT',
        },
      }),
    );
    await expectUniqueViolation(
      prisma.branchTaxProfileVersion.create({
        data: {
          branchId,
          version: 2,
          country: 'AU', currency: 'AUD', locale: 'en-AU', timezone: 'Australia/Sydney',
          taxRegime: 'AU_GST', taxMode: 'INCLUSIVE', issuancePolicy: 'ON_FINAL_SETTLEMENT',
        },
      }),
    );

    await prisma.branchTaxProfileVersion.update({
      where: { id: profileId }, data: { retiredAt: new Date() },
    });
    const active = await prisma.branchTaxProfileVersion.create({
      data: {
        branchId,
        version: 2,
        country: 'AU', currency: 'AUD', locale: 'en-AU', timezone: 'Australia/Sydney',
        taxRegime: 'AU_GST', taxMode: 'INCLUSIVE', issuancePolicy: 'ON_FINAL_SETTLEMENT',
      },
    });
    profileId = active.id;
  });

  it('enforces one context per order and keeps historical orders unbackfilled', async () => {
    const order = await createOrder('context');
    expect(await prisma.orderFinancialContext.count({ where: { orderId: order.id } })).toBe(0);
    await prisma.orderFinancialContext.create({
      data: {
        orderId: order.id,
        taxProfileVersionId: profileId,
        currency: 'AUD', locale: 'en-AU', timezone: 'Australia/Sydney',
        taxRegime: 'AU_GST', taxMode: 'INCLUSIVE', profileSnapshot: { version: 2 },
      },
    });
    await expectUniqueViolation(prisma.orderFinancialContext.create({
      data: {
        orderId: order.id,
        taxProfileVersionId: profileId,
        currency: 'AUD', locale: 'en-AU', timezone: 'Australia/Sydney',
        taxRegime: 'AU_GST', taxMode: 'INCLUSIVE', profileSnapshot: { version: 2 },
      },
    }));
  });

  it('enforces fiscal-document and refund idempotency constraints', async () => {
    const [firstOrder, secondOrder, thirdOrder] = await Promise.all([
      createOrder('primary-a'), createOrder('primary-b'), createOrder('primary-c'),
    ]);
    const primary = await createDocument(firstOrder.id, {
      documentSeries: 'AU', documentNumber: '000001', issueRequestId: `${tag}-issue`,
    });
    await expectUniqueViolation(createDocument(firstOrder.id));
    await expectUniqueViolation(createDocument(secondOrder.id, {
      documentSeries: 'AU', documentNumber: '000001', issueRequestId: `${tag}-issue-2`,
    }));
    await expectUniqueViolation(createDocument(thirdOrder.id, { issueRequestId: `${tag}-issue` }));

    const refund = await prisma.refund.create({
      data: {
        orderId: secondOrder.id, amount: 0, reason: 'schema test', method: 'CASH',
        createdById: ownerId, clientRequestId: `${tag}-refund`,
      },
    });
    refundIds.push(refund.id);
    await expectUniqueViolation(prisma.refund.create({
      data: {
        orderId: secondOrder.id, amount: 0, reason: 'duplicate', method: 'CASH',
        createdById: ownerId, clientRequestId: `${tag}-refund`,
      },
    }));

    const credit = await createDocument(secondOrder.id, {
      kind: 'CREDIT_NOTE', refundId: refund.id, documentSeries: 'AU', documentNumber: '000002',
    });
    await expectUniqueViolation(createDocument(thirdOrder.id, {
      kind: 'CREDIT_NOTE', refundId: refund.id, documentSeries: 'AU', documentNumber: '000003',
    }));
    expect(primary.kind).toBe('PRIMARY_SALE');
    expect(credit.kind).toBe('CREDIT_NOTE');
  });

  it('enforces OrderAdjustment branch/order integrity and request idempotency', async () => {
    const order = await createOrder('adjustment');
    const adjustment = await prisma.orderAdjustment.create({
      data: { orderId: order.id, branchId, scope: 'ORDER', type: 'DISCOUNT', payloadHash: `${tag}-hash`, requestId: `${tag}-adjustment` },
    });
    expect((await prisma.orderAdjustment.findMany({ where: { branchId } })).map((row) => row.id)).toContain(adjustment.id);
    await expectUniqueViolation(prisma.orderAdjustment.create({
      data: { orderId: order.id, branchId, scope: 'ORDER', type: 'DISCOUNT', payloadHash: `${tag}-hash`, requestId: `${tag}-adjustment` },
    }));
    await expect(prisma.orderAdjustment.create({
      data: { orderId: order.id, branchId: foreignBranchId, scope: 'ORDER', type: 'DISCOUNT', payloadHash: `${tag}-mismatch` },
    })).rejects.toMatchObject({ code: 'P2003' });
    await expect(prisma.orderAdjustment.create({
      data: { orderId: 'missing-order', branchId, scope: 'ORDER', type: 'DISCOUNT', payloadHash: `${tag}-missing-order` },
    })).rejects.toMatchObject({ code: 'P2003' });
    await expect(prisma.orderAdjustment.create({
      data: { orderId: order.id, branchId: 'missing-branch', scope: 'ORDER', type: 'DISCOUNT', payloadHash: `${tag}-missing-branch` },
    })).rejects.toMatchObject({ code: 'P2003' });
    expect((await prisma.orderFinancialContext.count({ where: { orderId: order.id } }))).toBe(0);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).totalAmount.toString()).toBe('0');
  });

  it('enforces matching financial context and required payload hashes', async () => {
    const [first, second] = await Promise.all([createOrder('context-a'), createOrder('context-b')]);
    const context = await prisma.orderFinancialContext.create({ data: { orderId: first.id, taxProfileVersionId: profileId, currency: 'AUD', locale: 'en-AU', timezone: 'Australia/Sydney', taxRegime: 'AU_GST', taxMode: 'INCLUSIVE', profileSnapshot: {} } });
    const valid = { branchId, scope: 'ORDER' as const, type: 'DISCOUNT' as const, payloadHash: `${tag}-context` };
    await expect(prisma.orderAdjustment.create({ data: { orderId: first.id, financialContextId: context.id, ...valid } })).resolves.toBeDefined();
    await expect(prisma.orderAdjustment.create({ data: { orderId: second.id, financialContextId: context.id, ...valid, payloadHash: `${tag}-cross` } })).rejects.toMatchObject({ code: 'P2003' });
    await expect(prisma.orderAdjustment.create({ data: { orderId: second.id, financialContextId: 'missing-context', ...valid, payloadHash: `${tag}-missing` } })).rejects.toMatchObject({ code: 'P2003' });
    const nullHashId = `${tag}-null-hash`;
    try {
      await prisma.$executeRaw`
        INSERT INTO "order_adjustments" ("id", "orderId", "branchId", "scope", "type", "payloadHash")
        VALUES (${nullHashId}, ${second.id}, ${branchId}, 'ORDER'::"OrderAdjustmentScope", 'DISCOUNT'::"OrderAdjustmentType", NULL)
      `;
      throw new Error('Expected payloadHash NOT NULL violation');
    } catch (error) {
      expect(error).toMatchObject({ code: 'P2010', meta: { code: '23502' } });
    }
    expect(await prisma.orderAdjustment.count({ where: { id: nullHashId } })).toBe(0);
    await expect(prisma.orderAdjustment.create({ data: { orderId: second.id, ...valid, payloadHash: `${tag}-null-context` } })).resolves.toBeDefined();
    expect((await prisma.order.findUniqueOrThrow({ where: { id: first.id } })).totalAmount.toString()).toBe('0');
  });
});
