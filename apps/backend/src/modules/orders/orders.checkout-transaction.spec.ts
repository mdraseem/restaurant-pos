import { OrdersService } from './orders.service';

describe('checkout bill transaction propagation', () => {
  it('uses the checkout transaction for the branch and passes it to discount resolution', async () => {
    const tx = {
      branch: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ restaurant: { loyaltyPointValue: 0 } }),
      },
    };
    const discount = jest.fn().mockResolvedValue({ amount: 0 });
    const service = Object.create(OrdersService.prototype) as OrdersService;
    Object.assign(service, {
      prisma: {},
      marketing: { resolveCheckoutDiscount: discount },
    });
    const internal = service as unknown as {
      resolveBill(
        branchId: string,
        order: unknown,
        adj: unknown,
        customerId: string | null,
        tx: unknown,
      ): Promise<unknown>;
    };
    await internal.resolveBill(
      'branch',
      {
        payments: [],
        items: [],
        customer: null,
        requestedRedeemPoints: 0,
        deliveryFee: 0,
      },
      {},
      null,
      tx,
    );
    expect(tx.branch.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'branch' },
      include: { restaurant: true },
    });
    expect(discount).toHaveBeenCalledWith(
      'branch',
      0,
      undefined,
      undefined,
      tx,
    );
  });
});
