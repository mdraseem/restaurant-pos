import { InventoryService } from './inventory.service';
import { SupplierInvoicesService } from './supplier-invoices.service';
import { lockBranchRestaurantFinancialState } from '../../common/financial/restaurant-coordination';

jest.mock('../../common/financial/restaurant-coordination', () => ({
  lockBranchRestaurantFinancialState: jest.fn(),
}));

describe('inventory and procurement coordination', () => {
  const lock = jest.mocked(lockBranchRestaurantFinancialState);
  const tx = {
    ingredient: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    supplierInvoice: {
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    supplierPayment: { create: jest.fn() },
    $queryRaw: jest.fn(),
  };
  const prisma = {
    $transaction: jest.fn((fn: (db: typeof tx) => unknown) => fn(tx)),
  };
  const inventory = new InventoryService(prisma as never, {} as never);
  const invoices = new SupplierInvoicesService(prisma as never);

  beforeEach(() => jest.clearAllMocks());

  it('rechecks ingredient ownership on the locked transaction before update', async () => {
    tx.ingredient.findFirst.mockResolvedValueOnce({ id: 'ingredient' });
    await inventory.updateIngredient('branch', 'ingredient', {
      name: 'Updated',
    });
    expect(tx.ingredient.findFirst).toHaveBeenCalledWith({
      where: { id: 'ingredient', branchId: 'branch' },
    });
    expect(lock.mock.invocationCallOrder[0]).toBeLessThan(
      tx.ingredient.findFirst.mock.invocationCallOrder[0],
    );
    expect(tx.ingredient.findFirst.mock.invocationCallOrder[0]).toBeLessThan(
      tx.ingredient.update.mock.invocationCallOrder[0],
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('rejects a foreign ingredient before writing', async () => {
    tx.ingredient.findFirst.mockResolvedValueOnce(null);
    await expect(
      inventory.updateIngredient('branch', 'foreign', {}),
    ).rejects.toThrow('Ingredient not found');
    expect(tx.ingredient.update).not.toHaveBeenCalled();
  });

  it.each(['payment', 'cancellation'])(
    '%s locks the invoice before reading its balance',
    async (action) => {
      tx.$queryRaw.mockResolvedValue([{ id: 'invoice' }]);
      tx.supplierInvoice.findFirst.mockResolvedValue({
        id: 'invoice',
        status: 'UNPAID',
        amountPaid: 0,
        totalAmount: 100,
      });
      if (action === 'payment') {
        await invoices.recordPayment('branch', 'invoice', 'user', {
          amount: 20,
          paymentMethod: 'CASH',
        } as never);
        expect(tx.supplierPayment.create).toHaveBeenCalled();
      } else {
        await invoices.cancelInvoice('branch', 'invoice');
      }
      expect(lock.mock.invocationCallOrder[0]).toBeLessThan(
        tx.$queryRaw.mock.invocationCallOrder[0],
      );
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.supplierInvoice.findFirst.mock.invocationCallOrder[0],
      );
      expect(
        tx.supplierInvoice.findFirst.mock.invocationCallOrder[0],
      ).toBeLessThan(tx.supplierInvoice.update.mock.invocationCallOrder[0]);
      expect(tx.$queryRaw).toHaveBeenCalledWith(
        expect.anything(),
        'invoice',
        'branch',
      );
    },
  );

  it.each([
    [
      'ingredient creation',
      () => inventory.createIngredient('branch', {} as never),
    ],
    [
      'ingredient update',
      () => inventory.updateIngredient('branch', 'ingredient', {}),
    ],
    [
      'supplier payment',
      () => invoices.recordPayment('branch', 'invoice', 'user', {} as never),
    ],
    ['invoice cancellation', () => invoices.cancelInvoice('branch', 'invoice')],
  ])(
    '%s stops before reads and writes when coordination fails',
    async (_name, run) => {
      lock.mockRejectedValueOnce(new Error('lock failed'));
      await expect(run()).rejects.toThrow('lock failed');
      expect(lock).toHaveBeenCalledWith(tx, 'branch');
      expect(tx.ingredient.findFirst).not.toHaveBeenCalled();
      expect(tx.supplierInvoice.findFirst).not.toHaveBeenCalled();
      expect(tx.supplierPayment.create).not.toHaveBeenCalled();
      expect(tx.$queryRaw).not.toHaveBeenCalled();
    },
  );
});
