import { PublicMenuService } from './public-menu.service';

const table = {
  id: 'table-1',
  name: null,
  number: 7,
  floor: {
    branch: {
      id: 'branch-1',
      financialProfileRevision: 12,
      name: 'Australian Branch',
      country: 'IN',
      taxRegime: 'INDIA_GST',
      taxMode: 'EXCLUSIVE',
      taxLabel: null,
      taxId: null,
      gstNumber: '27ABCDE1234F1Z5',
      restaurant: { currency: 'INR', timezone: 'Asia/Kolkata' },
      taxProfileVersions: [
        {
          country: 'AU',
          currency: 'AUD',
          locale: 'en-AU',
          timezone: 'Australia/Melbourne',
          taxRegime: 'AU_GST',
          taxMode: 'INCLUSIVE',
          taxIdentifier: '51824753556',
          standardTaxRate: '10',
          createOperationId: 'a121a00f-512f-4967-a78d-9f3e060ec62f',
          createPayloadHash: 'private-hash',
        },
      ],
    },
  },
};

describe('PublicMenuService financial metadata', () => {
  it('uses the active branch profile and preserves item prices and tax rates', async () => {
    const prisma = {
      table: { findUnique: jest.fn().mockResolvedValue(table) },
      menuCategory: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'category-1',
            items: [
              { id: 'taxable', price: '11.00', taxRatePercent: '10.00' },
              { id: 'gst-free', price: '10.00', taxRatePercent: '0.00' },
            ],
          },
        ]),
      },
    };
    const service = new PublicMenuService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.getMenuByQrToken('opaque-token');

    expect(result.financialProfile).toEqual({
      country: 'AU',
      currency: 'AUD',
      locale: 'en-AU',
      timezone: 'Australia/Melbourne',
      taxRegime: 'AU_GST',
      taxMode: 'INCLUSIVE',
      taxLabel: 'GST',
    });
    expect(result.financialProfile).not.toHaveProperty('taxIdentifier');
    expect(JSON.stringify(result)).not.toContain('createOperationId');
    expect(JSON.stringify(result)).not.toContain('private-hash');
    expect(JSON.stringify(result)).not.toContain('financialProfileRevision');
    expect(result.categories[0].items).toEqual([
      { id: 'taxable', price: '11.00', taxRatePercent: '10.00' },
      { id: 'gst-free', price: '10.00', taxRatePercent: '0.00' },
    ]);
  });
});
