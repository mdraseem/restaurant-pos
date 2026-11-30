/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
import { ConflictException, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { AuditService } from '../src/audit/audit.service';
import { OrdersService } from '../src/modules/orders/orders.service';
import { TaxProfilesService } from '../src/modules/tax-profiles/tax-profiles.service';
import { PrismaService } from '../src/prisma/prisma.service';

const run = process.env.TAX_PROFILES_E2E === '1' ? describe : describe.skip;
const testDatabase = 'kitchnlive_settlement_concurrency';
const tag = `tax-profile-${randomUUID().slice(0, 8)}`;
const password = 'Tax-Profile-Test-Password';
const auditFailureSuffix = randomUUID().replace(/-/g, '');
const auditFailureFunction = `tax_profile_audit_failure_${auditFailureSuffix}`;
const auditFailureTrigger = `tax_profile_audit_failure_trigger_${auditFailureSuffix}`;
const config = {
  country: 'AU',
  currency: 'AUD',
  locale: 'en-AU',
  timezone: 'Australia/Sydney',
  taxRegime: 'AU_GST',
  taxMode: 'INCLUSIVE',
  taxRegistered: false,
  issuancePolicy: 'ON_FINAL_SETTLEMENT',
  cashRoundingEnabled: false,
} as const;

run('tax profile management and order context (PostgreSQL integration)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let verification: PrismaClient;
  let audit: AuditService;
  let profiles: TaxProfilesService;
  let orders: OrdersService;
  let branchId: string;
  let foreignBranchId: string;
  let userId: string;
  let roleId: string;
  let menuItemId: string;
  let agent: ReturnType<typeof request.agent>;
  const orderIds: string[] = [];
  const revision = async () => (await prisma.branch.findUniqueOrThrow({
    where: { id: branchId }, select: { financialProfileRevision: true },
  })).financialProfileRevision;
  const createRequest = async () => ({
    ...config, expectedRevision: await revision(), operationId: randomUUID(),
  });

  beforeAll(async () => {
    const databaseName = new URL(
      process.env.DATABASE_URL ?? '',
    ).pathname.replace(/^\//, '');
    if (databaseName !== testDatabase)
      throw new Error(`Refusing tax profile tests outside ${testDatabase}`);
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
    verification = new PrismaClient();
    await verification.$connect();
    audit = app.get(AuditService);
    profiles = app.get(TaxProfilesService);
    orders = app.get(OrdersService);
    const owner = await prisma.user.findFirstOrThrow({
      where: { email: 'owner@demo.local' },
      select: { restaurantId: true },
    });
    const permission = await prisma.permission.findFirstOrThrow({
      where: { key: 'settings.manage' },
    });
    const role = await prisma.role.create({
      data: {
        restaurantId: owner.restaurantId,
        name: tag,
        label: tag,
        isSystem: false,
        permissions: { create: { permissionId: permission.id } },
      },
    });
    roleId = role.id;
    const [branch, foreign] = await Promise.all([
      prisma.branch.create({
        data: { restaurantId: owner.restaurantId, name: `${tag}-local` },
      }),
      prisma.branch.create({
        data: { restaurantId: owner.restaurantId, name: `${tag}-foreign` },
      }),
    ]);
    branchId = branch.id;
    foreignBranchId = foreign.id;
    const user = await prisma.user.create({
      data: {
        restaurantId: owner.restaurantId,
        roleId: role.id,
        name: tag,
        email: `${tag}@example.test`,
        passwordHash: await bcrypt.hash(password, 12),
        branches: { create: { branchId } },
      },
    });
    userId = user.id;
    const floor = await prisma.floor.create({ data: { branchId, name: tag } });
    const category = await prisma.menuCategory.create({
      data: { branchId, name: tag },
    });
    const item = await prisma.menuItem.create({
      data: {
        branchId,
        categoryId: category.id,
        name: tag,
        price: 10,
        taxRatePercent: 0,
      },
    });
    menuItemId = item.id;
    agent = request.agent(app.getHttpServer());
    await agent
      .post('/api/v1/auth/login')
      .send({ email: user.email, password })
      .expect(201);
  });

  afterAll(async () => {
    await dropAuditFailureTrigger();
    await prisma.auditLog.deleteMany({ where: { userId } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.user.delete({ where: { id: userId } });
    await prisma.role.delete({ where: { id: roleId } });
    await prisma.branch.deleteMany({
      where: { id: { in: [branchId, foreignBranchId] } },
    });
    await verification.$disconnect();
    await app.close();
  });

  const dropAuditFailureTrigger = async () => {
    if (!prisma) return;
    await prisma.$executeRawUnsafe(
      `DROP TRIGGER IF EXISTS "${auditFailureTrigger}" ON "audit_logs"`,
    );
    await prisma.$executeRawUnsafe(
      `DROP FUNCTION IF EXISTS "${auditFailureFunction}"()`,
    );
  };

  const withForcedAuditInsertFailure = async <T>(
    operation: () => Promise<T>,
  ) => {
    await prisma.$executeRawUnsafe(`
      CREATE FUNCTION "${auditFailureFunction}"()
      RETURNS trigger AS $$
      BEGIN
        IF NEW."action" = 'tax_profile.activated' THEN
          RAISE EXCEPTION 'forced tax-profile audit insert failure';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER "${auditFailureTrigger}"
      BEFORE INSERT ON "audit_logs"
      FOR EACH ROW EXECUTE FUNCTION "${auditFailureFunction}"()
    `);
    try {
      return await operation();
    } finally {
      await dropAuditFailureTrigger();
    }
  };

  it('requires settings.manage plus explicit branch assignment and validates Australian profiles', async () => {
    const created = await agent
      .post(`/api/v1/tax-profiles/versions?branchId=${branchId}`)
      .send({
        ...(await createRequest()),
        taxIdentifierType: 'ABN',
        taxIdentifier: '51824753556',
      })
      .expect(201);
    expect(created.body.version).toBe(1);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: {
        userId,
        action: 'tax_profile.activated',
        entityId: created.body.id,
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit.metadata).toMatchObject({
      branchId,
      taxIdentifierLastFour: '3556',
    });
    expect(JSON.stringify(audit.metadata)).not.toContain('51824753556');
    await agent
      .get(`/api/v1/tax-profiles/current?branchId=${branchId}`)
      .expect(200)
      .expect(({ body }) => expect(body.currency).toBe('AUD'));
    await agent
      .get(`/api/v1/tax-profiles/current?branchId=${foreignBranchId}`)
      .expect(403);
    await agent
      .post(`/api/v1/tax-profiles/versions?branchId=${branchId}`)
      .send({ ...(await createRequest()), taxIdentifierType: 'ABN', taxIdentifier: '123' })
      .expect(400);
  });

  it('retains the existing AuditService default-client path', async () => {
    await audit.record({
      userId,
      action: 'tax_profile.default_audit_path_test',
      entity: 'BranchTaxProfileVersion',
      metadata: { branchId },
    });
    await expect(
      prisma.auditLog.findFirstOrThrow({
        where: { userId, action: 'tax_profile.default_audit_path_test' },
      }),
    ).resolves.toBeDefined();
  });

  it('rolls back profile creation when the database rejects its audit insert', async () => {
    const beforeVersions = await verification.branchTaxProfileVersion.count({
      where: { branchId },
    });
    const beforeActive =
      await verification.branchTaxProfileVersion.findFirstOrThrow({
        where: { branchId, retiredAt: null },
      });
    const beforeAudits = await verification.auditLog.count({
      where: { userId, action: 'tax_profile.activated' },
    });

    const body = await createRequest();
    await withForcedAuditInsertFailure(() =>
      agent
        .post(`/api/v1/tax-profiles/versions?branchId=${branchId}`)
        .send(body)
        .expect(500),
    );

    expect(
      await verification.branchTaxProfileVersion.count({ where: { branchId } }),
    ).toBe(beforeVersions);
    expect(
      await verification.branchTaxProfileVersion.findFirstOrThrow({
        where: { branchId, retiredAt: null },
      }),
    ).toMatchObject({ id: beforeActive.id, version: beforeActive.version });
    expect(
      await verification.auditLog.count({
        where: { userId, action: 'tax_profile.activated' },
      }),
    ).toBe(beforeAudits);
  });

  it('rolls back historical activation when the database rejects its audit insert', async () => {
    await profiles.createAndActivate(branchId, userId, await createRequest());
    const versions = await verification.branchTaxProfileVersion.findMany({
      where: { branchId },
      orderBy: { version: 'asc' },
    });
    const target = versions.find((profile) => profile.retiredAt !== null);
    const beforeActive = versions.find((profile) => profile.retiredAt === null);
    expect(target).toBeDefined();
    expect(beforeActive).toBeDefined();
    const beforeAudits = await verification.auditLog.count({
      where: { userId, action: 'tax_profile.activated' },
    });

    const expectedRevision = await revision();
    await withForcedAuditInsertFailure(() =>
      agent
        .post(
          `/api/v1/tax-profiles/versions/${target!.version}/activate?branchId=${branchId}`,
        )
        .send({ expectedRevision })
        .expect(500),
    );

    const afterTarget =
      await verification.branchTaxProfileVersion.findUniqueOrThrow({
        where: { id: target!.id },
      });
    const afterActive =
      await verification.branchTaxProfileVersion.findFirstOrThrow({
        where: { branchId, retiredAt: null },
      });
    expect(afterTarget.retiredAt).not.toBeNull();
    expect(afterActive.id).toBe(beforeActive!.id);
    expect(
      await verification.auditLog.count({
        where: { userId, action: 'tax_profile.activated' },
      }),
    ).toBe(beforeAudits);
  });

  it('serializes concurrent profile activation and preserves unique versions', async () => {
    const before = await prisma.branchTaxProfileVersion.aggregate({
      where: { branchId },
      _max: { version: true },
    });
    const expectedRevision = await revision();
    const auditsBefore = await prisma.auditLog.count({ where: { userId, action: 'tax_profile.activated' } });
    const countBefore = await prisma.branchTaxProfileVersion.count({ where: { branchId } });
    const results = await Promise.allSettled([
      profiles.createAndActivate(branchId, userId, { ...config, expectedRevision, operationId: randomUUID() }),
      profiles.createAndActivate(branchId, userId, { ...config, expectedRevision, operationId: randomUUID() }),
    ]);
    const succeeded = results.filter((result) => result.status === 'fulfilled');
    const failed = results.filter((result) => result.status === 'rejected');
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    if (succeeded[0].status !== 'fulfilled' || failed[0].status !== 'rejected') throw new Error('Unexpected concurrency results');
    expect(succeeded[0].value.version).toBe((before._max.version ?? 0) + 1);
    expect(failed[0].reason).toBeInstanceOf(ConflictException);
    expect(await prisma.branchTaxProfileVersion.count({ where: { branchId } })).toBe(countBefore + 1);
    expect(await revision()).toBe(expectedRevision + 1);
    expect(await prisma.auditLog.count({ where: { userId, action: 'tax_profile.activated' } })).toBe(auditsBefore + 1);
    expect(
      await prisma.branchTaxProfileVersion.count({
        where: { branchId, retiredAt: null },
      }),
    ).toBe(1);
  });

  it('serializes concurrent reactivation and leaves exactly one active immutable version', async () => {
    const versions = await prisma.branchTaxProfileVersion.findMany({
      where: { branchId },
      orderBy: { version: 'asc' },
    });
    const [first, second] = versions;
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    const before = {
      country: first.country,
      currency: first.currency,
      locale: first.locale,
      timezone: first.timezone,
      taxRegime: first.taxRegime,
      taxMode: first.taxMode,
      taxRegistered: first.taxRegistered,
      taxIdentifier: first.taxIdentifier,
      supplierLegalName: first.supplierLegalName,
      supplierTradingName: first.supplierTradingName,
      standardTaxRate: first.standardTaxRate?.toString() ?? null,
      issuancePolicy: first.issuancePolicy,
      cashRoundingEnabled: first.cashRoundingEnabled,
      cashRoundingIncrement: first.cashRoundingIncrement?.toString() ?? null,
    };
    const auditsBefore = await prisma.auditLog.count({
      where: { userId, action: 'tax_profile.activated' },
    });

    const expectedRevision = await revision();
    const activationResults = await Promise.allSettled([
      profiles.activate(branchId, first.version, userId, expectedRevision),
      profiles.activate(branchId, second.version, userId, expectedRevision),
    ]);
    expect(activationResults.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const failedActivation = activationResults.find((result) => result.status === 'rejected');
    expect(failedActivation?.status).toBe('rejected');
    if (failedActivation?.status !== 'rejected') throw new Error('Expected stale activation');
    expect(failedActivation.reason).toBeInstanceOf(ConflictException);

    const active = await prisma.branchTaxProfileVersion.findMany({
      where: { branchId, retiredAt: null },
    });
    expect(active).toHaveLength(1);
    expect(
      await prisma.auditLog.count({
        where: { userId, action: 'tax_profile.activated' },
      }),
    ).toBeGreaterThan(auditsBefore);
    const reread = await prisma.branchTaxProfileVersion.findUniqueOrThrow({
      where: { id: first.id },
    });
    expect({
      country: reread.country,
      currency: reread.currency,
      locale: reread.locale,
      timezone: reread.timezone,
      taxRegime: reread.taxRegime,
      taxMode: reread.taxMode,
      taxRegistered: reread.taxRegistered,
      taxIdentifier: reread.taxIdentifier,
      supplierLegalName: reread.supplierLegalName,
      supplierTradingName: reread.supplierTradingName,
      standardTaxRate: reread.standardTaxRate?.toString() ?? null,
      issuancePolicy: reread.issuancePolicy,
      cashRoundingEnabled: reread.cashRoundingEnabled,
      cashRoundingIncrement: reread.cashRoundingIncrement?.toString() ?? null,
    }).toEqual(before);
  });

  it('denies profile mutation for a branch without explicit membership', async () => {
    await agent
      .post(`/api/v1/tax-profiles/versions?branchId=${foreignBranchId}`)
      .send({ ...config, expectedRevision: 0, operationId: randomUUID() })
      .expect(403);
  });

  it('captures one context for new orders and retains it across later profile changes and rounds', async () => {
    const order = await orders.createOrder(branchId, userId, {
      type: 'TAKEAWAY',
      items: [{ menuItemId, quantity: 1, modifierIds: [] }],
    });
    orderIds.push(order.id);
    const context = await prisma.orderFinancialContext.findUniqueOrThrow({
      where: { orderId: order.id },
    });
    await profiles.createAndActivate(branchId, userId, await createRequest());
    await orders.addItems(branchId, order.id, [
      { menuItemId, quantity: 1, modifierIds: [] },
    ]);
    const retained = await prisma.orderFinancialContext.findUniqueOrThrow({
      where: { orderId: order.id },
    });
    expect(retained.id).toBe(context.id);
    expect(retained.taxProfileVersionId).toBe(context.taxProfileVersionId);
    expect(
      await prisma.orderFinancialContext.count({
        where: { orderId: order.id },
      }),
    ).toBe(1);
  });

  it('captures a fully committed profile when order creation races profile activation', async () => {
    const body = await createRequest();
    const [activatedProfile, order] = await Promise.all([
      profiles.createAndActivate(branchId, userId, {
        ...body,
        supplierLegalName: `${tag}-concurrent-profile`,
      }),
      orders.createOrder(branchId, userId, {
        type: 'TAKEAWAY',
        items: [{ menuItemId, quantity: 1, modifierIds: [] }],
      }),
    ]);
    orderIds.push(order.id);
    const context = await prisma.orderFinancialContext.findUniqueOrThrow({
      where: { orderId: order.id },
      include: { taxProfileVersion: true },
    });

    // Either transaction may acquire the branch lock first, but context must
    // reference one complete committed version, never a partially activated row.
    expect(context.taxProfileVersion.branchId).toBe(branchId);
    expect(context.currency).toBe(context.taxProfileVersion.currency);
    expect(context.locale).toBe(context.taxProfileVersion.locale);
    expect(context.timezone).toBe(context.taxProfileVersion.timezone);
    expect(activatedProfile.branchId).toBe(branchId);
  });

  it('does not replace the original financial context when order lines change or the order is cancelled', async () => {
    const order = await orders.createOrder(branchId, userId, {
      type: 'TAKEAWAY',
      items: [
        { menuItemId, quantity: 2, modifierIds: [] },
        { menuItemId, quantity: 1, modifierIds: [] },
      ],
    });
    orderIds.push(order.id);
    const original = await prisma.orderFinancialContext.findUniqueOrThrow({
      where: { orderId: order.id },
    });
    const items = await prisma.orderItem.findMany({
      where: { orderId: order.id },
      orderBy: { id: 'asc' },
    });

    await orders.updateOrderItem(branchId, order.id, items[0].id, userId, {
      quantity: 1,
    });
    await orders.removeOrderItem(
      branchId,
      order.id,
      items[1].id,
      userId,
      'financial-context-integrity',
    );
    await orders.cancelOrder(
      branchId,
      order.id,
      userId,
      'financial-context-integrity',
    );

    const retained = await prisma.orderFinancialContext.findUniqueOrThrow({
      where: { orderId: order.id },
    });
    expect(retained.id).toBe(original.id);
    expect(retained.taxProfileVersionId).toBe(original.taxProfileVersionId);
    expect(
      await prisma.orderFinancialContext.count({
        where: { orderId: order.id },
      }),
    ).toBe(1);
  });
});
