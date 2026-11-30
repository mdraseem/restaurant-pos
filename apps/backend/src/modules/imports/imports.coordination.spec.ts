import { ImportsService } from './imports.service';
import { lockBranchRestaurantFinancialState } from '../../common/financial/restaurant-coordination';

jest.mock('../../common/financial/restaurant-coordination', () => ({
  lockBranchRestaurantFinancialState: jest.fn(),
}));

describe('ingredient import coordination', () => {
  const lock = jest.mocked(lockBranchRestaurantFinancialState);
  const db = {
    ingredient: {
      findMany: jest.fn().mockResolvedValue([]),
      createManyAndReturn: jest
        .fn()
        .mockResolvedValue([{ id: 'i1', name: 'Flour' }]),
    },
    stockMovement: {
      groupBy: jest.fn().mockResolvedValue([]),
      createMany: jest.fn(),
    },
  };
  const prisma = {
    ...db,
    $transaction: jest.fn((fn: (tx: typeof db) => unknown) => fn(db)),
  };
  const audit = { record: jest.fn() };
  const service = new ImportsService(prisma as never, audit as never);
  const file = {
    buffer: Buffer.from('name,unit,openingStock\nFlour,KG,2\n'),
    originalname: 'ingredients.csv',
  };
  const opts = { commit: false, updateExisting: true, skipInvalid: false };

  beforeEach(() => jest.clearAllMocks());

  it('does not acquire a lock or write during preview', async () => {
    await service.run('ingredients', 'branch', 'user', file, opts);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(lock).not.toHaveBeenCalled();
    expect(db.ingredient.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('locks before transaction reads and nested import writes', async () => {
    await service.run('ingredients', 'branch', 'user', file, {
      ...opts,
      commit: true,
    });
    expect(lock).toHaveBeenCalledWith(db, 'branch');
    expect(lock.mock.invocationCallOrder[0]).toBeLessThan(
      db.ingredient.findMany.mock.invocationCallOrder[0],
    );
    expect(db.ingredient.createManyAndReturn).toHaveBeenCalledTimes(1);
    expect(db.stockMovement.createMany).toHaveBeenCalledTimes(1);
  });
});
