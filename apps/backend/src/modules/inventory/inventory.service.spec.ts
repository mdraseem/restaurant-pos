import { orderedStockNeeds } from './inventory.service';

describe('orderedStockNeeds', () => {
  it('uses immutable ingredient IDs rather than cart insertion order', () => {
    const forward = new Map([
      ['ingredient-b', 2],
      ['ingredient-a', 1],
    ]);
    const reversed = new Map([
      ['ingredient-a', 1],
      ['ingredient-b', 2],
    ]);

    expect(orderedStockNeeds(forward)).toEqual([
      ['ingredient-a', 1],
      ['ingredient-b', 2],
    ]);
    expect(orderedStockNeeds(reversed)).toEqual(orderedStockNeeds(forward));
  });
});
