import { MarketingService } from './marketing.service';
import { lockBranchRestaurantFinancialState } from '../../common/financial/restaurant-coordination';

jest.mock('../../common/financial/restaurant-coordination', () => ({
  lockBranchRestaurantFinancialState: jest.fn(),
}));

describe('marketing financial coordination', () => {
  const lock = jest.mocked(lockBranchRestaurantFinancialState);
  const tx = {
    coupon: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    promotion: {
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
  };
  const prisma = {
    $transaction: jest.fn((fn: (db: typeof tx) => unknown) => fn(tx)),
  };
  const service = new MarketingService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    tx.coupon.findUnique.mockResolvedValue(null);
    tx.coupon.findFirst.mockResolvedValue({ id: 'coupon' });
    tx.promotion.findFirst.mockResolvedValue({ id: 'promotion' });
  });

  it.each([
    [
      'coupon activation',
      () => service.setCouponActive('branch', 'coupon', true),
      () => tx.coupon.update,
    ],
    [
      'coupon deletion',
      () => service.deleteCoupon('branch', 'coupon'),
      () => tx.coupon.delete,
    ],
    [
      'promotion activation',
      () => service.setPromotionActive('branch', 'promotion', true),
      () => tx.promotion.update,
    ],
    [
      'promotion deletion',
      () => service.deletePromotion('branch', 'promotion'),
      () => tx.promotion.delete,
    ],
  ])('%s acquires the lock before writing', async (_name, run, write) => {
    await run();
    expect(lock).toHaveBeenCalledWith(tx, 'branch');
    expect(lock.mock.invocationCallOrder[0]).toBeLessThan(
      write().mock.invocationCallOrder[0],
    );
  });

  it('does not write if lock acquisition fails', async () => {
    lock.mockRejectedValueOnce(new Error('lock failed'));
    await expect(service.deleteCoupon('branch', 'coupon')).rejects.toThrow(
      'lock failed',
    );
    expect(tx.coupon.findFirst).not.toHaveBeenCalled();
    expect(tx.coupon.delete).not.toHaveBeenCalled();
  });

  it('uses the supplied checkout transaction for timezone, promotion and coupon reads', async () => {
    const checkoutTx = {
      branch: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ restaurant: { timezone: 'Australia/Sydney' } }),
      },
      promotion: { findMany: jest.fn().mockResolvedValue([]) },
      coupon: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'c1',
          code: 'SAVE',
          kind: 'FLAT',
          value: 5,
          minOrderAmount: 0,
          maxDiscount: null,
          validFrom: null,
          validUntil: null,
          usageLimit: null,
          usedCount: 0,
          isActive: true,
        }),
      },
    };
    await expect(
      service.resolveCheckoutDiscount(
        'branch',
        20,
        'SAVE',
        new Date('2026-11-25T00:00:00Z'),
        checkoutTx as never,
      ),
    ).resolves.toMatchObject({ amount: 5, couponId: 'c1' });
    expect(checkoutTx.branch.findUnique).toHaveBeenCalled();
    expect(checkoutTx.promotion.findMany).toHaveBeenCalled();
    expect(checkoutTx.coupon.findUnique).toHaveBeenCalled();
  });
});
