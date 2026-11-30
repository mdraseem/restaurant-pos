import { OrdersController } from './orders.controller';

describe('OrdersController HTML receipt financial context', () => {
  it('rejects an invalid saved context before rendering an HTML receipt', async () => {
    const controller = Object.create(OrdersController.prototype) as OrdersController;
    const send = jest.fn();
    Object.assign(controller, {
      branchAccess: { assertAssignedAccess: jest.fn().mockResolvedValue(undefined) },
      ordersService: {
        getBillForPrint: jest.fn().mockResolvedValue({
          overrides: { isProvisional: false },
          order: {
            id: 'order-1',
            financialContext: {
              currency: 'AUD', locale: 'en-AU', timezone: 'Australia/Melbourne',
              taxRegime: 'AU_GST', taxMode: 'INCLUSIVE', profileSnapshot: {},
            },
            branch: {
              country: 'IN',
              taxRegime: 'INDIA_GST',
              taxMode: 'INCLUSIVE',
              taxId: null,
              gstNumber: '27ABCDE1234F1Z5',
              taxLabel: null,
              restaurant: { name: 'India branch', currency: 'INR', timezone: 'Asia/Kolkata' },
            },
          },
        }),
      },
      verifactu: { qrForOrder: jest.fn() },
    });

    await expect(
      controller.receipt(
        { id: 'user-1', restaurantId: 'restaurant-1', permissions: [] } as never,
        'branch-1',
        'order-1',
        {},
        { type: jest.fn().mockReturnValue({ send }) } as never,
      ),
    ).rejects.toThrow('Persisted order financial context is incomplete or inconsistent');

    expect(send).not.toHaveBeenCalled();
  });

  it('rejects an invalid saved context before generating an ESC/POS job', async () => {
    const controller = Object.create(
      OrdersController.prototype,
    ) as OrdersController;
    const sendJob = jest.fn();
    Object.assign(controller, {
      branchAccess: {
        assertAssignedAccess: jest.fn().mockResolvedValue(undefined),
      },
      ordersService: {
        getBillForPrint: jest.fn().mockResolvedValue({
          overrides: { isProvisional: false },
          order: {
            id: 'order-1',
            financialContext: {
              currency: 'AUD',
              locale: 'en-AU',
              timezone: 'Australia/Melbourne',
              taxRegime: 'AU_GST',
              taxMode: 'INCLUSIVE',
              profileSnapshot: {},
            },
            branch: {
              country: 'IN',
              taxRegime: 'INDIA_GST',
              taxMode: 'INCLUSIVE',
              taxId: null,
              gstNumber: '27ABCDE1234F1Z5',
              taxLabel: null,
              restaurant: {
                name: 'India branch',
                currency: 'INR',
                timezone: 'Asia/Kolkata',
              },
            },
          },
        }),
      },
      sendJob,
    });

    await expect(
      controller.printUsb(
        {
          id: 'user-1',
          restaurantId: 'restaurant-1',
          permissions: [],
        } as never,
        'branch-1',
        'order-1',
        undefined,
        undefined,
        {},
      ),
    ).rejects.toThrow(
      'Persisted order financial context is incomplete or inconsistent',
    );

    expect(sendJob).not.toHaveBeenCalled();
  });
});
