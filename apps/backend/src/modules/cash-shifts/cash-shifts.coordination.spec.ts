import { CashShiftsService } from './cash-shifts.service';
import { lockBranchRestaurantFinancialState } from '../../common/financial/restaurant-coordination';

jest.mock('../../common/financial/restaurant-coordination', () => ({
  lockBranchRestaurantFinancialState: jest.fn(),
}));

describe('cash shift financial coordination', () => {
  const lock = jest.mocked(lockBranchRestaurantFinancialState);
  const tx = {
    $queryRaw: jest.fn(),
    cashShift: { findFirst: jest.fn(), create: jest.fn() },
    cashMovement: { create: jest.fn() },
  };
  const prisma = {
    $transaction: jest.fn((fn: (db: typeof tx) => unknown) => fn(tx)),
  };
  const service = new CashShiftsService(prisma as never, {} as never);

  beforeEach(() => jest.clearAllMocks());

  it.each([
    [
      'open',
      () =>
        service.open('branch', 'user', { drawerId: 'drawer', openingFloat: 0 }),
    ],
    [
      'movement',
      () => service.addMovement('branch', 'shift', 'user', {} as never),
    ],
    ['close', () => service.close('branch', 'shift', 'user', {} as never)],
  ])(
    '%s stops before lower-level locks and writes when coordination fails',
    async (_name, run) => {
      lock.mockRejectedValueOnce(new Error('lock failed'));
      await expect(run()).rejects.toThrow('lock failed');
      expect(lock).toHaveBeenCalledWith(tx, 'branch');
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(tx.cashShift.findFirst).not.toHaveBeenCalled();
      expect(tx.cashShift.create).not.toHaveBeenCalled();
      expect(tx.cashMovement.create).not.toHaveBeenCalled();
    },
  );
});
