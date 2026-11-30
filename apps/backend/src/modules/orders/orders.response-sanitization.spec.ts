import { OrdersService } from './orders.service';

describe('order response branch projection', () => {
  it('omits branch concurrency revision while preserving existing branch and order fields', async () => {
    const order = {
      id: 'order-1',
      orderNumber: '20261126-0001',
      totalAmount: '11.00',
      financialContext: {
        currency: 'AUD',
        locale: 'en-AU',
        taxMode: 'INCLUSIVE',
      },
      branch: {
        id: 'branch-1',
        name: 'Main',
        country: 'AU',
        taxMode: 'INCLUSIVE',
        financialProfileRevision: 3,
        restaurant: { id: 'restaurant-1', name: 'Restaurant', currency: 'AUD' },
      },
    };
    const prisma = { order: { findFirst: jest.fn().mockResolvedValue(order) } };
    const service = new OrdersService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const response = await service.getOrder('branch-1', 'order-1');

    expect(response).toMatchObject({
      id: 'order-1',
      orderNumber: '20261126-0001',
      financialContext: {
        currency: 'AUD',
        locale: 'en-AU',
        taxMode: 'INCLUSIVE',
      },
      branch: {
        id: 'branch-1',
        name: 'Main',
        country: 'AU',
        restaurant: { currency: 'AUD' },
      },
    });
    expect(response.branch).not.toHaveProperty('financialProfileRevision');
  });
});
