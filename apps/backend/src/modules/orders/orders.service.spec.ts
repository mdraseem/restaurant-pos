import { OrdersService } from './orders.service';

const legacyIndia = {
  country: 'IN',
  taxRegime: 'INDIA_GST',
  taxMode: 'INCLUSIVE',
  taxId: null,
  gstNumber: '27ABCDE1234F1Z5',
  restaurant: { currency: 'INR', timezone: 'Asia/Kolkata' },
};

function activeProfile(overrides: Record<string, unknown> = {}) {
  return {
    id: 'profile-v2',
    version: 2,
    country: 'AU',
    currency: 'AUD',
    locale: 'en-AU',
    timezone: 'Australia/Melbourne',
    taxRegime: 'AU_GST',
    taxMode: 'INCLUSIVE',
    taxRegistered: true,
    taxIdentifierType: 'ABN',
    taxIdentifier: '51824753556',
    supplierLegalName: null,
    supplierTradingName: null,
    standardTaxRate: { toString: () => '10' },
    issuancePolicy: 'ON_FINAL_SETTLEMENT',
    cashRoundingEnabled: false,
    cashRoundingIncrement: null,
    effectiveAt: new Date('2026-11-25T00:00:00Z'),
    ...overrides,
  };
}

function buildCreateOrderService(options: {
  profile?: Record<string, unknown> | null;
  branch?: Record<string, unknown>;
  itemPrice?: number;
  taxRate?: number;
  quantity?: number;
}) {
  let createData: Record<string, any> | undefined;
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ value: '0' }]),
    branchTaxProfileVersion: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          options.profile === undefined ? activeProfile() : options.profile,
        ),
    },
    branch: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        restaurantId: 'restaurant-1',
        ...legacyIndia,
        ...options.branch,
      }),
    },
    deliveryZone: {
      count: jest.fn().mockResolvedValue(0),
      findFirst: jest.fn(),
    },
    order: {
      create: jest.fn().mockImplementation(({ data }) => {
        createData = data;
        return { id: 'order-1', items: [] };
      }),
    },
    orderFinancialContext: {
      create: jest.fn().mockResolvedValue({ id: 'context-1' }),
    },
    table: { update: jest.fn() },
  };
  const prisma = {
    menuItem: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'item-1',
          branchId: 'branch-1',
          name: 'Item',
          price: options.itemPrice ?? 11,
          taxRatePercent: options.taxRate ?? 10,
          halfPrice: null,
        },
      ]),
    },
    modifier: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn(async (callback) => callback(tx)),
  };
  Object.assign(tx, { menuItem: prisma.menuItem, modifier: prisma.modifier });
  const service = Object.create(OrdersService.prototype) as OrdersService;
  Object.assign(service, {
    prisma,
    realtime: { emitToBranch: jest.fn() },
    notifications: {
      notifyByPermission: jest.fn().mockResolvedValue(undefined),
    },
    webhooks: { emitForBranch: jest.fn().mockResolvedValue(undefined) },
  });
  jest
    .spyOn(service as any, 'nextOrderNumber')
    .mockResolvedValue('20261125-0001');
  jest.spyOn(service as any, 'generateKots').mockResolvedValue(undefined);
  jest.spyOn(service, 'getOrder').mockResolvedValue({
    id: 'order-1',
    orderNumber: '20261125-0001',
    type: 'TAKEAWAY',
    table: null,
    customer: null,
    guestName: null,
  } as never);

  return {
    service,
    tx,
    get createData() {
      if (!createData) throw new Error('Order was not created');
      return createData;
    },
  };
}

async function createTestOrder(
  fixture: ReturnType<typeof buildCreateOrderService>,
  quantity = 1,
) {
  await fixture.service.createOrder('branch-1', 'user-1', {
    type: 'TAKEAWAY',
    items: [{ menuItemId: 'item-1', quantity, modifierIds: [] }],
  });
}

it('reads the integration minimum after coordination before creating the order', async () => {
  const fixture = buildCreateOrderService({
    branch: {
      restaurant: {
        currency: 'INR',
        timezone: 'Asia/Kolkata',
        onlineMinOrderAmount: 100,
      },
    },
  });
  await expect(
    fixture.service.createOrder(
      'branch-1',
      'user-1',
      {
        type: 'TAKEAWAY',
        items: [{ menuItemId: 'item-1', quantity: 1, modifierIds: [] }],
      },
      { useRestaurantMinimum: true },
    ),
  ).rejects.toThrow('Minimum order');
  expect(fixture.tx.$queryRaw).toHaveBeenCalled();
  expect(
    fixture.tx.branch.findUniqueOrThrow.mock.invocationCallOrder.at(-1),
  ).toBeGreaterThan(fixture.tx.$queryRaw.mock.invocationCallOrder.at(-1)!);
  expect(fixture.tx.order.create).not.toHaveBeenCalled();
});

function savedOrderContext(overrides: Record<string, unknown> = {}) {
  return {
    id: 'saved-context',
    currency: 'AUD',
    locale: 'en-AU',
    timezone: 'Australia/Melbourne',
    taxRegime: 'AU_GST',
    taxMode: 'INCLUSIVE',
    profileSnapshot: {
      country: 'AU',
      currency: 'AUD',
      locale: 'en-AU',
      timezone: 'Australia/Melbourne',
      taxRegime: 'AU_GST',
      taxMode: 'INCLUSIVE',
      taxIdentifier: '51824753556',
      standardTaxRate: '10',
    },
    ...overrides,
  };
}

function buildAddItemsService(options: {
  financialContext?: Record<string, unknown> | null;
  branch?: Record<string, unknown>;
  itemPrice?: number;
  taxRate?: number;
}) {
  const financialContext =
    options.financialContext === undefined
      ? savedOrderContext()
      : options.financialContext;
  const order = {
    id: 'order-1',
    status: 'OPEN',
    payments: [],
    financialContext,
    branch: { ...legacyIndia, ...options.branch },
  };
  const createdItems: Array<Record<string, unknown>> = [];
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'order-1', value: '0' }]),
    branch: {
      findUniqueOrThrow: jest
        .fn()
        .mockResolvedValue({ restaurantId: 'restaurant-1' }),
    },
    order: {
      findUniqueOrThrow: jest.fn().mockResolvedValue(order),
      update: jest.fn().mockResolvedValue(order),
    },
    orderItem: {
      create: jest.fn().mockImplementation(({ data }) => {
        const item = { id: `line-${createdItems.length + 1}`, ...data };
        createdItems.push(item);
        return item;
      }),
      findMany: jest.fn().mockImplementation(() => createdItems),
    },
  };
  const prisma = {
    menuItem: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'item-1',
          branchId: 'branch-1',
          name: 'Added item',
          price: options.itemPrice ?? 11,
          taxRatePercent: options.taxRate ?? 10,
          halfPrice: null,
        },
      ]),
    },
    modifier: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn(async (callback) => callback(tx)),
  };
  Object.assign(tx, { menuItem: prisma.menuItem, modifier: prisma.modifier });
  const service = Object.create(OrdersService.prototype) as OrdersService;
  Object.assign(service, { prisma, realtime: { emitToBranch: jest.fn() } });
  jest.spyOn(service as any, 'generateKots').mockResolvedValue(undefined);
  jest.spyOn(service, 'getOrder').mockResolvedValue(order as never);

  return { service, tx, order, createdItems };
}

async function addTestItem(fixture: ReturnType<typeof buildAddItemsService>) {
  await fixture.service.addItems('branch-1', 'order-1', [
    { menuItemId: 'item-1', quantity: 1, modifierIds: [] },
  ]);
}

describe('restaurant coordination for order writes', () => {
  it('refuses cancellation when a payment appears before the order lock', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'order-1', value: '0' }]),
      branch: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ restaurantId: 'restaurant-1' }),
      },
      order: {
        findFirst: jest.fn().mockResolvedValue({
          status: 'OPEN',
          payments: [{ id: 'payment' }],
          kots: [],
        }),
        updateMany: jest.fn(),
      },
    };
    const service = Object.create(OrdersService.prototype) as OrdersService;
    Object.assign(service, {
      prisma: {
        order: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ status: 'OPEN', payments: [], kots: [] }),
        },
        $transaction: jest.fn((callback: (value: typeof tx) => unknown) =>
          callback(tx),
        ),
      },
    });
    await expect(
      service.cancelOrder('branch-1', 'order-1', 'user-1'),
    ).rejects.toThrow('already has a payment');
    expect(tx.order.updateMany).not.toHaveBeenCalled();
  });

  it('prices a new order from the post-lock transaction read', async () => {
    const fixture = buildCreateOrderService({ itemPrice: 11 });
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'item-1',
        branchId: 'branch-1',
        name: 'Item',
        price: 22,
        taxRatePercent: 10,
        halfPrice: null,
      },
    ]);
    Object.assign(fixture.tx, { menuItem: { findMany } });
    await createTestOrder(fixture);
    expect(fixture.createData).toMatchObject({ subtotal: 22, totalAmount: 22 });
    expect(fixture.tx.$queryRaw.mock.invocationCallOrder[2]).toBeLessThan(
      findMany.mock.invocationCallOrder[0],
    );
  });

  it('does not create an order when coordination fails', async () => {
    const fixture = buildCreateOrderService({});
    fixture.tx.$queryRaw.mockRejectedValueOnce(new Error('lock failed'));
    await expect(createTestOrder(fixture)).rejects.toThrow('lock failed');
    expect(fixture.tx.order.create).not.toHaveBeenCalled();
    expect(fixture.tx.orderFinancialContext.create).not.toHaveBeenCalled();
  });

  it('does not add an item when coordination fails', async () => {
    const fixture = buildAddItemsService({});
    fixture.tx.$queryRaw.mockRejectedValueOnce(new Error('lock failed'));
    await expect(addTestItem(fixture)).rejects.toThrow('lock failed');
    expect(fixture.tx.orderItem.create).not.toHaveBeenCalled();
    expect(fixture.tx.order.update).not.toHaveBeenCalled();
  });
});

describe('OrdersService listForManagement', () => {
  it('returns each order financial currency and locale without fabricating a legacy context', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'usd-order',
        financialContext: { currency: 'USD', locale: 'en-US' },
      },
      { id: 'legacy-order', financialContext: null },
    ]);
    const service = Object.create(OrdersService.prototype) as OrdersService;
    Object.assign(service, { prisma: { order: { findMany } } });

    const orders = await service.listForManagement('branch-1', {
      tab: 'history',
    });

    expect(orders).toEqual([
      {
        id: 'usd-order',
        financialContext: { currency: 'USD', locale: 'en-US' },
      },
      { id: 'legacy-order', financialContext: null },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          financialContext: { select: { currency: true, locale: true } },
        }),
      }),
    );
  });
});

describe('OrdersService createOrder financial authority', () => {
  it('uses an inclusive AU profile instead of a conflicting exclusive legacy branch', async () => {
    const fixture = buildCreateOrderService({
      branch: {
        ...legacyIndia,
        country: 'AU',
        taxRegime: 'CUSTOM',
        taxMode: 'EXCLUSIVE',
        restaurant: { currency: 'AUD', timezone: 'Australia/Melbourne' },
      },
      itemPrice: 11,
    });

    await createTestOrder(fixture);

    expect(fixture.createData).toMatchObject({
      subtotal: 11,
      taxAmount: 1,
      totalAmount: 11,
    });
    expect(fixture.createData.subtotal - fixture.createData.taxAmount).toBe(10);
    expect(fixture.createData.items.create[0]).toMatchObject({
      unitPriceSnapshot: 11,
      lineTotal: 11,
      taxRateSnapshot: 10,
    });
    expect(fixture.tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      fixture.tx.order.create.mock.invocationCallOrder[0],
    );
  });

  it('uses an exclusive AU profile instead of a conflicting inclusive legacy branch', async () => {
    const profile = activeProfile({ taxMode: 'EXCLUSIVE' });
    const fixture = buildCreateOrderService({ profile, itemPrice: 10 });

    await createTestOrder(fixture);

    expect(fixture.createData).toMatchObject({
      subtotal: 11,
      taxAmount: 1,
      totalAmount: 11,
    });
    expect(fixture.createData.items.create[0]).toMatchObject({
      unitPriceSnapshot: 11,
      lineTotal: 11,
    });
    expect(fixture.tx.orderFinancialContext.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        taxProfileVersionId: 'profile-v2',
        taxMode: 'EXCLUSIVE',
      }),
    });
  });

  it('preserves GST-free item pricing under AU_GST', async () => {
    const fixture = buildCreateOrderService({ itemPrice: 10, taxRate: 0 });

    await createTestOrder(fixture);

    expect(fixture.createData).toMatchObject({
      subtotal: 10,
      taxAmount: 0,
      totalAmount: 10,
    });
  });

  it('retains India profile inclusive pricing', async () => {
    const fixture = buildCreateOrderService({
      profile: activeProfile({
        id: 'india-v3',
        country: 'IN',
        currency: 'INR',
        locale: 'en-IN',
        timezone: 'Asia/Kolkata',
        taxRegime: 'INDIA_GST',
        taxMode: 'INCLUSIVE',
        taxIdentifier: '27ABCDE1234F1Z5',
      }),
      itemPrice: 118,
      taxRate: 18,
    });

    await createTestOrder(fixture);

    expect(fixture.createData).toMatchObject({
      subtotal: 118,
      taxAmount: 18,
      totalAmount: 118,
    });
  });

  it('retains legacy branch pricing and does not create a financial context without a profile', async () => {
    const fixture = buildCreateOrderService({
      profile: null,
      branch: {
        ...legacyIndia,
        taxMode: 'EXCLUSIVE',
        restaurant: { currency: 'INR', timezone: 'Asia/Kolkata' },
      },
      itemPrice: 10,
    });

    await createTestOrder(fixture);

    expect(fixture.createData).toMatchObject({
      subtotal: 11,
      taxAmount: 1,
      totalAmount: 11,
    });
    expect(fixture.tx.orderFinancialContext.create).not.toHaveBeenCalled();
  });

  it('uses the same active profile version and mode for pricing and the persisted snapshot', async () => {
    const fixture = buildCreateOrderService({
      profile: activeProfile({
        id: 'profile-v9',
        version: 9,
        taxMode: 'EXCLUSIVE',
      }),
      itemPrice: 10,
    });

    await createTestOrder(fixture);

    const snapshot =
      fixture.tx.orderFinancialContext.create.mock.calls[0][0].data;
    expect(fixture.createData.totalAmount).toBe(11);
    expect(snapshot).toMatchObject({
      taxProfileVersionId: 'profile-v9',
      taxMode: 'EXCLUSIVE',
    });
    expect(snapshot.profileSnapshot).toMatchObject({
      profileVersionId: 'profile-v9',
      version: 9,
      taxMode: 'EXCLUSIVE',
    });
  });

  it('rejects an invalid active profile before persisting the order', async () => {
    const fixture = buildCreateOrderService({
      profile: activeProfile({
        standardTaxRate: { toString: () => 'invalid' },
      }),
    });

    await expect(createTestOrder(fixture)).rejects.toThrow(
      'Active financial profile is incomplete or invalid',
    );

    expect(fixture.tx.order.create).not.toHaveBeenCalled();
    expect(fixture.tx.orderFinancialContext.create).not.toHaveBeenCalled();
  });

  it('retains existing rounding through the established pricing helpers', async () => {
    const fixture = buildCreateOrderService({
      itemPrice: 33.33,
      taxRate: 5,
      quantity: 3,
    });

    await createTestOrder(fixture, 3);

    expect(fixture.createData).toMatchObject({
      subtotal: 99.99,
      taxAmount: 4.76,
      totalAmount: 99.99,
    });
  });
});

describe('OrdersService addItems financial authority', () => {
  it('uses an existing inclusive AU context instead of a current exclusive branch mode', async () => {
    const fixture = buildAddItemsService({
      branch: {
        ...legacyIndia,
        country: 'AU',
        taxRegime: 'CUSTOM',
        taxMode: 'EXCLUSIVE',
        restaurant: { currency: 'AUD', timezone: 'Australia/Melbourne' },
      },
      itemPrice: 11,
    });

    await addTestItem(fixture);

    expect(fixture.createdItems[0]).toMatchObject({
      unitPriceSnapshot: 11,
      lineTotal: 11,
      taxRateSnapshot: 10,
    });
    expect((fixture.createdItems[0].lineTotal as number) - 1).toBe(10);
    expect(fixture.tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          subtotal: 11,
          taxAmount: 1,
          totalAmount: 11,
        }),
      }),
    );
  });

  it('uses a saved exclusive context despite a current inclusive branch mode', async () => {
    const fixture = buildAddItemsService({
      financialContext: savedOrderContext({
        taxMode: 'EXCLUSIVE',
        profileSnapshot: {
          ...savedOrderContext().profileSnapshot,
          taxMode: 'EXCLUSIVE',
        },
      }),
      itemPrice: 10,
    });

    await addTestItem(fixture);

    expect(fixture.createdItems[0]).toMatchObject({
      unitPriceSnapshot: 11,
      lineTotal: 11,
    });
  });

  it('does not consult an active profile and leaves the saved context unchanged', async () => {
    const context = savedOrderContext({ id: 'profile-at-creation' });
    const fixture = buildAddItemsService({ financialContext: context });
    const before = JSON.stringify(context);

    await addTestItem(fixture);

    expect(JSON.stringify(context)).toBe(before);
    expect(fixture.tx).not.toHaveProperty('branchTaxProfileVersion');
    expect(fixture.tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({
          financialContext: expect.anything(),
        }),
      }),
    );
  });

  it('retains legacy branch pricing without substituting a profile', async () => {
    const fixture = buildAddItemsService({
      financialContext: null,
      branch: { ...legacyIndia, taxMode: 'EXCLUSIVE' },
      itemPrice: 10,
    });

    await addTestItem(fixture);

    expect(fixture.createdItems[0]).toMatchObject({
      unitPriceSnapshot: 11,
      lineTotal: 11,
    });
  });

  it('preserves GST-free and India GST item behavior', async () => {
    const gstFree = buildAddItemsService({ itemPrice: 10, taxRate: 0 });
    const india = buildAddItemsService({
      financialContext: savedOrderContext({
        currency: 'INR',
        locale: 'en-IN',
        timezone: 'Asia/Kolkata',
        taxRegime: 'INDIA_GST',
        profileSnapshot: {
          country: 'IN',
          currency: 'INR',
          locale: 'en-IN',
          timezone: 'Asia/Kolkata',
          taxRegime: 'INDIA_GST',
          taxMode: 'INCLUSIVE',
          taxIdentifier: '27ABCDE1234F1Z5',
          standardTaxRate: '5',
        },
      }),
      itemPrice: 118,
      taxRate: 18,
    });

    await addTestItem(gstFree);
    await addTestItem(india);

    expect(gstFree.createdItems[0]).toMatchObject({
      lineTotal: 10,
      taxRateSnapshot: 0,
    });
    expect(india.createdItems[0]).toMatchObject({
      lineTotal: 118,
      taxRateSnapshot: 18,
    });
  });

  it('rejects an invalid saved context before persisting a new line', async () => {
    const fixture = buildAddItemsService({
      financialContext: savedOrderContext({ profileSnapshot: {} }),
    });

    await expect(addTestItem(fixture)).rejects.toThrow(
      'Persisted order financial context is incomplete or inconsistent',
    );

    expect(fixture.tx.orderItem.create).not.toHaveBeenCalled();
    expect(fixture.tx.order.update).not.toHaveBeenCalled();
  });

  it('recomputes quantity changes from immutable line totals and tax-rate snapshots', async () => {
    const service = Object.create(OrdersService.prototype) as OrdersService;
    const tx = {
      orderItem: {
        findMany: jest.fn().mockResolvedValue([
          {
            quantity: 2,
            lineTotal: 22,
            taxRateSnapshot: 10,
          },
        ]),
      },
      order: { update: jest.fn().mockResolvedValue(undefined) },
    };

    await (service as any).recomputeTotals(tx, 'order-1');

    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'order-1' },
      data: { subtotal: 22, taxAmount: 2, totalAmount: 22 },
    });
  });
});

describe('merge financial contexts', () => {
  it('merges orders with identical saved contexts', async () => {
    const context = {
      taxProfileVersionId: 'p',
      currency: 'AUD',
      locale: 'en-AU',
      timezone: 'UTC',
      taxRegime: 'AU_GST',
      taxMode: 'INCLUSIVE',
      profileSnapshot: { version: 1 },
    };
    const tx = {
      order: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'target',
            status: 'OPEN',
            payments: [],
            financialContext: context,
            tableId: null,
          },
          {
            id: 'source',
            status: 'OPEN',
            payments: [],
            financialContext: { ...context },
            tableId: null,
          },
        ]),
        update: jest.fn().mockResolvedValue({ id: 'target' }),
      },
      orderItem: {
        updateMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      kot: { updateMany: jest.fn() },
    };
    const service = Object.create(OrdersService.prototype) as OrdersService;
    Object.assign(service, {
      prisma: { $transaction: (fn: (t: unknown) => unknown) => fn(tx) },
      realtime: { emitToBranch: jest.fn() },
    });
    jest.spyOn(service as any, 'coordinateBranch').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'lockOrder').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'lockTables').mockResolvedValue(undefined);
    jest
      .spyOn(service, 'getOrder')
      .mockResolvedValue({ id: 'target' } as never);
    await expect(
      service.mergeOrders('branch', 'target', 'source'),
    ).resolves.toEqual({ id: 'target' });
    expect(tx.orderItem.updateMany).toHaveBeenCalledWith({
      where: { orderId: 'source' },
      data: { orderId: 'target' },
    });
  });
  it.each([
    [
      'different currencies',
      {
        taxProfileVersionId: 'p',
        currency: 'INR',
        locale: 'en-AU',
        timezone: 'UTC',
        taxRegime: 'AU_GST',
        taxMode: 'INCLUSIVE',
        profileSnapshot: {},
      },
    ],
    ['missing context', null],
  ])('rejects %s before moving lines', async (_label, sourceContext) => {
    const context = {
      taxProfileVersionId: 'p',
      currency: 'AUD',
      locale: 'en-AU',
      timezone: 'UTC',
      taxRegime: 'AU_GST',
      taxMode: 'INCLUSIVE',
      profileSnapshot: {},
    };
    const tx = {
      order: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'target',
            status: 'OPEN',
            payments: [],
            financialContext: context,
          },
          {
            id: 'source',
            status: 'OPEN',
            payments: [],
            financialContext: sourceContext,
          },
        ]),
      },
      orderItem: { updateMany: jest.fn() },
    };
    const service = Object.create(OrdersService.prototype) as OrdersService;
    Object.assign(service, {
      prisma: { $transaction: (fn: (t: unknown) => unknown) => fn(tx) },
    });
    jest.spyOn(service as any, 'coordinateBranch').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'lockOrder').mockResolvedValue(undefined);
    await expect(
      service.mergeOrders('branch', 'target', 'source'),
    ).rejects.toThrow('different financial contexts');
    expect(tx.orderItem.updateMany).not.toHaveBeenCalled();
  });
});
