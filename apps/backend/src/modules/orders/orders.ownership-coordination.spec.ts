import { OrdersService } from './orders.service';
import { lockBranchRestaurantFinancialState } from '../../common/financial/restaurant-coordination';

jest.mock('../../common/financial/restaurant-coordination', () => ({
  lockBranchRestaurantFinancialState: jest.fn(),
}));

describe('order branch ownership after coordination', () => {
  const lock = jest.mocked(lockBranchRestaurantFinancialState);
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'order' }]),
    customer: { findFirst: jest.fn() },
    order: { updateMany: jest.fn(), update: jest.fn() },
  };
  const prisma = {
    customer: { findFirst: jest.fn() },
    order: { findFirst: jest.fn() },
    $transaction: jest.fn((fn: (db: typeof tx) => unknown) => fn(tx)),
  };
  const service = Object.create(OrdersService.prototype) as OrdersService;
  Object.assign(service, { prisma });

  beforeEach(() => jest.clearAllMocks());

  it('revalidates the customer on the coordinated transaction before editing', async () => {
    prisma.customer.findFirst.mockResolvedValueOnce({ id: 'customer' });
    tx.customer.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.updateOrder('branch', 'order', 'user', {
        customerId: 'customer',
      }),
    ).rejects.toThrow('Customer not found');
    expect(tx.customer.findFirst).toHaveBeenCalledWith({
      where: { id: 'customer', branchId: 'branch' },
      select: { id: true },
    });
    expect(lock.mock.invocationCallOrder[0]).toBeLessThan(
      tx.customer.findFirst.mock.invocationCallOrder[0],
    );
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('includes branch ownership in the acceptance compare-and-set', async () => {
    prisma.order.findFirst.mockResolvedValueOnce({
      status: 'OPEN',
      acceptance: 'PENDING',
      items: [],
    });
    tx.order.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      service.acceptOrder('branch', 'order', 'user'),
    ).rejects.toThrow();
    expect(tx.order.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'order',
          branchId: 'branch',
          status: 'OPEN',
          acceptance: 'PENDING',
        },
      }),
    );
  });
});
