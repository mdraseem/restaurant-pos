/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- supertest bodies are untyped by design */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';

const run = process.env.FINANCIAL_SAFETY_E2E === '1' ? describe : describe.skip;
const tag = `upi-safety-${randomUUID().slice(0, 8)}`;

run('UPI financial-context enforcement (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let owner: ReturnType<typeof request.agent>;
  let restaurantId: string;
  let ownerId: string;
  let audBranchId: string;
  let inrBranchId: string;
  let audMenuItemId: string;
  let inrMenuItemId: string;

  const createOrder = (branchId: string, menuItemId: string) =>
    owner.post(`/api/v1/orders?branchId=${branchId}`).send({
      type: 'TAKEAWAY',
      items: [{ menuItemId, quantity: 1, modifierIds: [] }],
    });

  beforeAll(async () => {
    const database = new URL(process.env.DATABASE_URL ?? '');
    if (
      database.hostname !== '127.0.0.1' ||
      database.port !== '5432' ||
      database.username !== 'kitchnlive_user' ||
      database.pathname !== '/kitchnlive_settlement_concurrency'
    ) {
      throw new Error('Refusing financial-safety tests outside the isolated settlement database');
    }

    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({ increment: () => Promise.resolve({ totalHits: 1, timeToExpire: 60, isBlocked: false, timeToBlockExpire: 0 }) })
      .compile();
    app = mod.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api', { exclude: [] });
    await app.init();
    prisma = app.get(PrismaService);

    owner = request.agent(app.getHttpServer());
    await owner.post('/api/v1/auth/login').send({ email: 'owner@demo.local', password: 'Password123!' }).expect(201);
    const demoOwner = await prisma.user.findFirstOrThrow({ where: { email: 'owner@demo.local' }, select: { id: true, restaurantId: true } });
    ownerId = demoOwner.id;
    restaurantId = demoOwner.restaurantId;

    const [audBranch, inrBranch] = await Promise.all([
      prisma.branch.create({ data: { restaurantId, name: `${tag}-AU`, country: 'AU' } }),
      prisma.branch.create({ data: { restaurantId, name: `${tag}-IN`, country: 'IN' } }),
    ]);
    audBranchId = audBranch.id;
    inrBranchId = inrBranch.id;
    await prisma.userBranch.createMany({ data: [{ userId: ownerId, branchId: audBranchId }, { userId: ownerId, branchId: inrBranchId }] });
    await prisma.branchTaxProfileVersion.createMany({
      data: [
        { branchId: audBranchId, version: 1, country: 'AU', currency: 'AUD', locale: 'en-AU', timezone: 'Australia/Sydney', taxRegime: 'AU_GST', taxMode: 'INCLUSIVE', issuancePolicy: 'ON_FINAL_SETTLEMENT' },
        { branchId: inrBranchId, version: 1, country: 'IN', currency: 'INR', locale: 'en-IN', timezone: 'Asia/Kolkata', taxRegime: 'INDIA_GST', taxMode: 'INCLUSIVE', issuancePolicy: 'ON_FINAL_SETTLEMENT' },
      ],
    });
    const [audCategory, inrCategory] = await Promise.all([
      prisma.menuCategory.create({ data: { branchId: audBranchId, name: `${tag}-AU` } }),
      prisma.menuCategory.create({ data: { branchId: inrBranchId, name: `${tag}-IN` } }),
    ]);
    const [audItem, inrItem] = await Promise.all([
      prisma.menuItem.create({ data: { branchId: audBranchId, categoryId: audCategory.id, name: `${tag}-AU`, price: 10 } }),
      prisma.menuItem.create({ data: { branchId: inrBranchId, categoryId: inrCategory.id, name: `${tag}-IN`, price: 10 } }),
    ]);
    audMenuItemId = audItem.id;
    inrMenuItemId = inrItem.id;
  });

  afterAll(async () => {
    await prisma.branch.deleteMany({ where: { id: { in: [audBranchId, inrBranchId] } } });
    await app.close();
  });

  it('rejects direct UPI checkout and refund API requests outside the active India/INR profile', async () => {
    const openOrder = await createOrder(audBranchId, audMenuItemId).expect(201);
    await owner
      .post(`/api/v1/orders/${openOrder.body.id}/checkout?branchId=${audBranchId}`)
      .send({ payments: [{ method: 'UPI', amount: 10 }] })
      .expect(400);
    expect(await prisma.payment.count({ where: { orderId: openOrder.body.id } })).toBe(0);

    const paidOrder = await prisma.order.create({
      data: { branchId: audBranchId, createdById: ownerId, orderNumber: `${tag}-refund`, type: 'TAKEAWAY', status: 'PAID', subtotal: 10, totalAmount: 10 },
    });
    await owner
      .post(`/api/v1/orders/${paidOrder.id}/refund?branchId=${audBranchId}`)
      .send({ amount: 10, method: 'UPI', reason: 'direct API check' })
      .expect(400);
    expect(await prisma.refund.count({ where: { orderId: paidOrder.id } })).toBe(0);
  });

  it('preserves valid India/INR UPI checkout behavior', async () => {
    const order = await createOrder(inrBranchId, inrMenuItemId).expect(201);
    await owner
      .post(`/api/v1/orders/${order.body.id}/checkout?branchId=${inrBranchId}`)
      .send({ payments: [{ method: 'UPI', amount: 10 }] })
      .expect(201);
  });
});
