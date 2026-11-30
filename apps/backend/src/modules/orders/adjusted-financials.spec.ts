import {
  calculateAdjustedFinancials,
  decimalToMinor,
} from './adjusted-financials';
const base = {
  taxMode: 'INCLUSIVE' as const,
  currency: 'AUD',
  financialContextId: 'ctx',
  lines: [
    { orderItemId: 'a', lineTotal: '1.10', taxRateBasisPoints: 1000 },
    { orderItemId: 'b', lineTotal: '2.00', taxRateBasisPoints: 0 },
  ],
};
describe('adjusted financials', () => {
  it('calculates frozen gross-inclusive discounts and GST in minor units', () => {
    const r = calculateAdjustedFinancials({
      ...base,
      snapshots: [
        {
          version: 1,
          currency: 'AUD',
          financialContextId: 'ctx',
          allocations: [
            {
              orderItemId: 'a',
              grossMinor: 110,
              discountMinor: 10,
              taxRateBasisPoints: 1000,
            },
            {
              orderItemId: 'b',
              grossMinor: 200,
              discountMinor: 20,
              taxRateBasisPoints: 0,
            },
          ],
        },
      ],
    });
    expect(r).toMatchObject({
      originalGrossMinor: 310,
      discountMinor: 30,
      payableMinor: 280,
      taxMinor: 9,
    });
  });
  it('rejects unsupported or inconsistent snapshots without mutation', () => {
    expect(decimalToMinor('1.10')).toBe(110);
    expect(() => decimalToMinor('1.001')).toThrow();
    expect(() =>
      calculateAdjustedFinancials({
        ...base,
        taxMode: 'EXCLUSIVE',
        snapshots: [],
      }),
    ).toThrow(/tax-inclusive/);
    expect(() =>
      calculateAdjustedFinancials({
        ...base,
        snapshots: [
          {
            version: 1,
            currency: 'AUD',
            financialContextId: 'ctx',
            allocations: [
              {
                orderItemId: 'a',
                grossMinor: 110,
                discountMinor: 111,
                taxRateBasisPoints: 1000,
              },
            ],
          },
        ],
      }),
    ).toThrow(/exceeds/);
  });
});
