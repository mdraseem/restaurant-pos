import {
  lockRestaurantFinancialState,
  lockBranchRestaurantFinancialState,
  restaurantCoordinationKey,
} from './restaurant-coordination';
import type { Prisma } from '@prisma/client';

describe('restaurant financial coordination', () => {
  it('derives stable keys outside the signed int32 advisory range', () => {
    expect(restaurantCoordinationKey('restaurant-a')).toBe(
      restaurantCoordinationKey('restaurant-a'),
    );
    expect(restaurantCoordinationKey('restaurant-a')).toBeGreaterThan(
      2147483647n,
    );
    expect(restaurantCoordinationKey('restaurant-a')).not.toBe(
      restaurantCoordinationKey('restaurant-b'),
    );
  });

  it.each(['shared', 'exclusive'] as const)(
    'uses a transaction-scoped %s lock and restores the timeout',
    async (mode) => {
      const query = jest
        .fn<Promise<{ value: string }[]>, [Prisma.Sql]>()
        .mockResolvedValue([{ value: '0' }]);
      await lockRestaurantFinancialState(
        { $queryRaw: query } as never,
        'restaurant-a',
        mode,
      );
      expect(query).toHaveBeenCalledTimes(4);
      expect(query.mock.calls[2][0].sql).toContain(
        mode === 'shared'
          ? 'pg_advisory_xact_lock_shared'
          : 'pg_advisory_xact_lock(',
      );
      expect(query.mock.calls[3][0].values).toContain('0');
    },
  );

  it('propagates a lock failure before any later query', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ value: '0' }])
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('lock failed'));
    await expect(
      lockRestaurantFinancialState(
        { $queryRaw: query } as never,
        'restaurant-a',
        'exclusive',
      ),
    ).rejects.toThrow('lock failed');
    expect(query).toHaveBeenCalledTimes(3);
  });

  it('rejects a branch reassigned while waiting for the shared lock', async () => {
    const branch = jest
      .fn()
      .mockResolvedValueOnce({ restaurantId: 'a' })
      .mockResolvedValueOnce({ restaurantId: 'b' });
    const tx = {
      branch: { findUniqueOrThrow: branch },
      $queryRaw: jest.fn().mockResolvedValue([{ value: '0' }]),
    };
    await expect(
      lockBranchRestaurantFinancialState(tx as never, 'branch'),
    ).rejects.toThrow('Branch ownership changed');
    expect(tx.$queryRaw).toHaveBeenCalledTimes(4);
    expect(branch).toHaveBeenCalledTimes(2);
  });
});
