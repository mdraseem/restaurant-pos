import { MenuService } from './menu.service';
import { lockBranchRestaurantFinancialState } from '../../common/financial/restaurant-coordination';

jest.mock('../../common/financial/restaurant-coordination', () => ({
  lockBranchRestaurantFinancialState: jest.fn(),
}));

describe('menu financial coordination', () => {
  const lock = jest.mocked(lockBranchRestaurantFinancialState);
  const tx = {
    menuCategory: { findFirst: jest.fn() },
    modifierGroup: { count: jest.fn(), create: jest.fn() },
    menuItem: { create: jest.fn() },
  };
  const prisma = {
    $transaction: jest.fn((fn: (db: typeof tx) => unknown) => fn(tx)),
  };
  const service = new MenuService(prisma as never, {} as never);

  beforeEach(() => {
    jest.clearAllMocks();
    tx.menuCategory.findFirst.mockResolvedValue({ id: 'category' });
    tx.modifierGroup.count.mockResolvedValue(1);
  });

  it('checks branch-owned inputs after locking and creates nested joins in the transaction', async () => {
    await service.createItem('branch', {
      categoryId: 'category',
      modifierGroupIds: ['group'],
    } as never);
    expect(lock).toHaveBeenCalledWith(tx, 'branch');
    expect(tx.menuCategory.findFirst).toHaveBeenCalledWith({
      where: { id: 'category', branchId: 'branch' },
    });
    expect(lock.mock.invocationCallOrder[0]).toBeLessThan(
      tx.modifierGroup.count.mock.invocationCallOrder[0],
    );
    expect(tx.menuItem.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          branchId: 'branch',
          modifierGroups: {
            create: [{ modifierGroupId: 'group', sortOrder: 0 }],
          },
        }) as unknown,
      }),
    );
  });

  it('performs no nested modifier write if locking fails', async () => {
    lock.mockRejectedValueOnce(new Error('lock failed'));
    await expect(
      service.createModifierGroup('branch', { modifiers: [] } as never),
    ).rejects.toThrow('lock failed');
    expect(tx.modifierGroup.create).not.toHaveBeenCalled();
  });
});
