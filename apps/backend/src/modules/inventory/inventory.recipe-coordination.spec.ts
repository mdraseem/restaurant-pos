import { InventoryService } from './inventory.service';
import { lockBranchRestaurantFinancialState } from '../../common/financial/restaurant-coordination';

jest.mock('../../common/financial/restaurant-coordination', () => ({
  lockBranchRestaurantFinancialState: jest.fn(),
}));

describe('recipe financial coordination', () => {
  const lock = jest.mocked(lockBranchRestaurantFinancialState);
  const tx = {
    menuItem: {
      findFirst: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    ingredient: { count: jest.fn() },
    recipeIngredient: {
      deleteMany: jest.fn(),
      createMany: jest.fn(),
      findMany: jest.fn(),
    },
  };
  const prisma = {
    $transaction: jest.fn((fn: (db: typeof tx) => unknown) => fn(tx)),
  };
  const service = new InventoryService(prisma as never, {} as never);

  beforeEach(() => {
    jest.clearAllMocks();
    tx.menuItem.findFirst.mockResolvedValue({ id: 'item' });
    tx.ingredient.count.mockResolvedValue(1);
    tx.recipeIngredient.findMany.mockResolvedValue([
      {
        id: 'line',
        ingredientId: 'ingredient',
        quantity: 2,
        ingredient: { name: 'Ingredient', unit: 'kg', costPerUnit: 3 },
      },
    ]);
  });

  it('calculates and updates cost within the coordinated recipe transaction', async () => {
    const result = await service.setRecipe('branch', 'item', [
      { ingredientId: 'ingredient', quantity: 2 },
    ]);
    expect(lock).toHaveBeenCalledWith(tx, 'branch');
    expect(lock.mock.invocationCallOrder[0]).toBeLessThan(
      tx.ingredient.count.mock.invocationCallOrder[0],
    );
    expect(tx.menuItem.update).toHaveBeenCalledWith({
      where: { id: 'item' },
      data: { costPrice: 6 },
    });
    expect(result.totalCost).toBe(6);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('does not change recipe rows when coordination fails', async () => {
    lock.mockRejectedValueOnce(new Error('lock failed'));
    await expect(service.setRecipe('branch', 'item', [])).rejects.toThrow(
      'lock failed',
    );
    expect(tx.recipeIngredient.deleteMany).not.toHaveBeenCalled();
    expect(tx.menuItem.update).not.toHaveBeenCalled();
  });
});
