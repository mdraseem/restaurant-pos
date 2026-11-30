/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return -- supertest response bodies are untyped by design */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

const run = process.env.TERMINAL_WORKSTATION_HTTP_E2E === '1' ? describe : describe.skip;
const database = 'kitchnlive_settlement_concurrency';
const tag = `terminal-http-${randomUUID().slice(0, 8)}`;

run('terminal workstation HTTP checkout (PostgreSQL integration)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let manager: ReturnType<typeof request.agent>;
  const branchId = 'demo-branch';

  const createOrder = async (agent: ReturnType<typeof request.agent>) => {
    const item = await prisma.menuItem.findFirstOrThrow({ where: { branchId } });
    return (await agent.post(`/api/v1/orders?branchId=${branchId}`).send({
      type: 'TAKEAWAY', items: [{ menuItemId: item.id, quantity: 1, modifierIds: [] }],
    }).expect(201)).body as { id: string; totalAmount: number };
  };

  const checkout = (agent: ReturnType<typeof request.agent>, orderId: string, amount: number, cashDrawerId?: string) =>
    agent.post(`/api/v1/orders/${orderId}/checkout?branchId=${branchId}`).send({
      payments: [{ method: 'CASH', amount }], requestId: `${tag}-${randomUUID()}`, ...(cashDrawerId ? { cashDrawerId } : {}),
    });

  beforeAll(async () => {
    if (new URL(process.env.DATABASE_URL ?? '').pathname.replace(/^\//, '') !== database) throw new Error(`Refusing outside ${database}`);
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({ increment: () => Promise.resolve({ totalHits: 1, timeToExpire: 60, isBlocked: false, timeToBlockExpire: 0 }) })
      .compile();
    app = module.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api', { exclude: [] });
    await app.init();
    prisma = app.get(PrismaService);
    manager = request.agent(app.getHttpServer());
    await manager.post('/api/v1/auth/login').send({ email: 'owner@demo.local', password: 'Password123!' }).expect(201);
  });

  afterAll(async () => { await app?.close(); });

  it('issues an HttpOnly workstation cookie, resolves it, and attributes default and alternative cash drawers', async () => {
    const owner = await prisma.user.findFirstOrThrow({ where: { email: 'owner@demo.local' } });
    const drawerA = await prisma.cashDrawer.create({ data: { branchId, name: `${tag}-A` } });
    const drawerB = await prisma.cashDrawer.create({ data: { branchId, name: `${tag}-B` } });
    const shiftA = await prisma.cashShift.create({ data: { branchId, drawerId: drawerA.id, openingFloat: 0, openedById: owner.id } });
    const shiftB = await prisma.cashShift.create({ data: { branchId, drawerId: drawerB.id, openingFloat: 0, openedById: owner.id } });
    const terminal = await prisma.posTerminal.create({ data: { branchId, identifier: `${tag}-terminal`, displayName: 'HTTP terminal', defaultCashDrawerId: drawerA.id } });
    const enrollment = await manager.post(`/api/v1/settings/terminals/${terminal.id}/enrollments?branchId=${branchId}`).send({ workstationLabel: 'HTTP test' }).expect(201);
    const credential = enrollment.body.credential as string;
    expect(credential).toBeTruthy();

    await manager.post('/api/v1/settings/terminal-session/activate').set('Origin', 'https://untrusted.example').send({ credential }).expect(403);
    const activated = await manager.post('/api/v1/settings/terminal-session/activate').send({ credential }).expect(201);
    const terminalCookie = String(activated.headers['set-cookie']);
    expect(terminalCookie).toContain('HttpOnly');
    expect(terminalCookie).toContain('Path=/api');
    expect(terminalCookie).toContain('SameSite=Lax');
    expect(activated.headers['cache-control']).toContain('no-store');
    const resolved = await manager.get('/api/v1/settings/terminal-session').expect(200);
    expect(resolved.body.terminal).toMatchObject({ id: terminal.id, branchId, defaultCashDrawer: { id: drawerA.id } });

    const defaultOrder = await createOrder(manager);
    await checkout(manager, defaultOrder.id, Number(defaultOrder.totalAmount)).expect(201);
    const defaultPayment = await prisma.payment.findFirstOrThrow({ where: { orderId: defaultOrder.id } });
    expect(defaultPayment.cashShiftId).toBe(shiftA.id);

    const alternativeOrder = await createOrder(manager);
    await checkout(manager, alternativeOrder.id, Number(alternativeOrder.totalAmount), drawerB.id).expect(201);
    const alternativePayment = await prisma.payment.findFirstOrThrow({ where: { orderId: alternativeOrder.id } });
    expect(alternativePayment.cashShiftId).toBe(shiftB.id);
  });

  it('rejects missing, revoked, and deactivated workstation sessions without recording cash payments; card checkout remains independent', async () => {
    const owner = await prisma.user.findFirstOrThrow({ where: { email: 'owner@demo.local' } });
    const drawer = await prisma.cashDrawer.create({ data: { branchId, name: `${tag}-reject` } });
    await prisma.cashShift.create({ data: { branchId, drawerId: drawer.id, openingFloat: 0, openedById: owner.id } });
    const terminal = await prisma.posTerminal.create({ data: { branchId, identifier: `${tag}-reject-terminal`, displayName: 'Reject terminal', defaultCashDrawerId: drawer.id } });
    const enrollment = await manager.post(`/api/v1/settings/terminals/${terminal.id}/enrollments?branchId=${branchId}`).send({}).expect(201);
    await manager.post('/api/v1/settings/terminal-session/activate').send({ credential: enrollment.body.credential }).expect(201);

    const revokedOrder = await createOrder(manager);
    await manager.patch(`/api/v1/settings/terminal-enrollments/${enrollment.body.id}/revoke?branchId=${branchId}`).send({}).expect(200);
    await checkout(manager, revokedOrder.id, Number(revokedOrder.totalAmount)).expect(404);
    expect(await prisma.payment.count({ where: { orderId: revokedOrder.id } })).toBe(0);

    const freshEnrollment = await manager.post(`/api/v1/settings/terminals/${terminal.id}/enrollments?branchId=${branchId}`).send({}).expect(201);
    await manager.post('/api/v1/settings/terminal-session/activate').send({ credential: freshEnrollment.body.credential }).expect(201);
    await manager.post('/api/v1/settings/terminal-session/deactivate').set('Origin', 'https://untrusted.example').send({}).expect(403);
    await manager.get('/api/v1/settings/terminal-session').expect(200);
    const deactivated = await manager.post('/api/v1/settings/terminal-session/deactivate').send({}).expect(201);
    const clearedTerminalCookie = String(deactivated.headers['set-cookie']);
    expect(clearedTerminalCookie).toContain('nodedr_terminal=');
    expect(clearedTerminalCookie).toContain('Path=/api');
    const deactivatedOrder = await createOrder(manager);
    await checkout(manager, deactivatedOrder.id, Number(deactivatedOrder.totalAmount)).expect(404);
    expect(await prisma.payment.count({ where: { orderId: deactivatedOrder.id } })).toBe(0);

    const cardOrder = await createOrder(manager);
    await manager.post(`/api/v1/orders/${cardOrder.id}/checkout?branchId=${branchId}`).send({ payments: [{ method: 'CARD', amount: Number(cardOrder.totalAmount) }], requestId: `${tag}-card` }).expect(201);
    const cardPayment = await prisma.payment.findFirstOrThrow({ where: { orderId: cardOrder.id } });
    expect(cardPayment.cashShiftId).toBeNull();
  });

  it('requires an explicit open branch drawer when an activated terminal has no default drawer', async () => {
    const drawer = await prisma.cashDrawer.create({ data: { branchId, name: `${tag}-no-default` } });
    const terminal = await prisma.posTerminal.create({
      data: { branchId, identifier: `${tag}-no-default-terminal`, displayName: 'No default drawer terminal' },
    });
    const enrollment = await manager
      .post(`/api/v1/settings/terminals/${terminal.id}/enrollments?branchId=${branchId}`)
      .send({})
      .expect(201);
    await manager.post('/api/v1/settings/terminal-session/activate').send({ credential: enrollment.body.credential }).expect(201);

    const missingDrawerOrder = await createOrder(manager);
    await checkout(manager, missingDrawerOrder.id, Number(missingDrawerOrder.totalAmount)).expect(400);
    expect(await prisma.payment.count({ where: { orderId: missingDrawerOrder.id } })).toBe(0);

    const closedShiftOrder = await createOrder(manager);
    await checkout(manager, closedShiftOrder.id, Number(closedShiftOrder.totalAmount), drawer.id).expect(409);
    expect(await prisma.payment.count({ where: { orderId: closedShiftOrder.id } })).toBe(0);

    const opened = await manager
      .post(`/api/v1/cash-shifts/open?branchId=${branchId}`)
      .send({ drawerId: drawer.id, openingFloat: 0 })
      .expect(201);
    const validDrawerOrder = await createOrder(manager);
    await checkout(manager, validDrawerOrder.id, Number(validDrawerOrder.totalAmount), drawer.id).expect(201);
    const payment = await prisma.payment.findFirstOrThrow({ where: { orderId: validDrawerOrder.id } });
    expect(payment.cashShiftId).toBe(opened.body.id);
  });
});
