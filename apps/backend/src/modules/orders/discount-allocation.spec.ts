import { allocateDiscountMinorUnits } from './discount-allocation';

const lines = [{ orderItemId: 'b', grossMinor: 100, taxTreatment: 'TAXABLE' as const }, { orderItemId: 'a', grossMinor: 100, taxTreatment: 'GST_FREE' as const }];
const run = (amount: number, ids = ['a', 'b'], input = lines) => allocateDiscountMinorUnits({ requestedDiscountMinor: amount, eligibleOrderItemIds: ids, lines: input });

describe('allocateDiscountMinorUnits', () => {
  it('uses deterministic largest remainder and preserves tax treatment', () => {
    expect(run(1).map(x => [x.orderItemId, x.discountMinor])).toEqual([['a', 1], ['b', 0]]);
    expect(run(3, ['b', 'a'], [...lines].reverse()).reduce((n, x) => n + x.discountMinor, 0)).toBe(3);
    expect(run(1)[0].taxTreatment).toBe('GST_FREE');
  });
  it('allocates proportionally, conserves exactly, and caps at line values', () => {
    const result = run(10, ['a', 'b'], [{ ...lines[0], grossMinor: 300 }, { ...lines[1], grossMinor: 100 }]);
    expect(result.map(x => x.discountMinor)).toEqual([3, 7]);
    expect(result.reduce((n, x) => n + x.discountMinor, 0)).toBe(10);
    expect(run(200).map(x => x.discountMinor)).toEqual([100, 100]);
  });
  it('handles zero, frozen eligibility, all-zero, empty, and immutable inputs', () => {
    const input = [...lines, { orderItemId: 'new', grossMinor: 0, taxTreatment: 'TAXABLE' as const }]; const copy = structuredClone(input);
    expect(run(0).every(x => x.discountMinor === 0)).toBe(true);
    expect(run(50, ['a'], input).find(x => x.orderItemId === 'new')?.discountMinor).toBe(0);
    expect(input).toEqual(copy); expect(run(0, [], [])).toEqual([]);
    expect(() => run(1, ['a'], [{ ...lines[1], grossMinor: 0 }])).toThrow();
  });
  it('rejects invalid identifiers and monetary inputs', () => {
    expect(() => run(1, ['missing'])).toThrow(); expect(() => run(1, ['a', 'a'])).toThrow();
    expect(() => run(1, ['a'], [{ ...lines[0], orderItemId: 'a' }, { ...lines[1], orderItemId: 'a' }])).toThrow();
    for (const n of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) expect(() => run(n)).toThrow();
    expect(() => run(201)).toThrow();
  });
  it('uses BigInt safely for large minor units', () => {
    const n = Number.MAX_SAFE_INTEGER; const result = run(n, ['a'], [{ ...lines[1], grossMinor: n }]);
    expect(result[0].discountMinor).toBe(n); expect(Number.isSafeInteger(result[0].discountMinor)).toBe(true);
  });
});
