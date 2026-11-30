export type TaxMode = 'INCLUSIVE' | 'EXCLUSIVE';

export type AdjustedFinancialLine = Readonly<{
  orderItemId: string;
  lineTotal: string;
  taxRateBasisPoints: number;
}>;

export type AdjustmentSnapshot = Readonly<{
  version: 1;
  currency: string;
  financialContextId: string;
  allocations: readonly Readonly<{
    orderItemId: string;
    grossMinor: number;
    discountMinor: number;
    taxRateBasisPoints: number;
  }>[];
}>;

export type AdjustedFinancials = Readonly<{
  originalGrossMinor: number;
  discountMinor: number;
  payableMinor: number;
  taxMinor: number;
  lines: readonly Readonly<{
    orderItemId: string;
    originalGrossMinor: number;
    discountMinor: number;
    payableMinor: number;
    taxMinor: number;
  }>[];
}>;

export function decimalToMinor(value: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(value))
    throw new Error('Amount must be an exact non-negative two-decimal value');
  const [whole, fraction = ''] = value.split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(result))
    throw new Error('Amount exceeds safe minor-unit range');
  return result;
}

export function calculateAdjustedFinancials(
  input: Readonly<{
    taxMode: TaxMode;
    currency: string;
    financialContextId: string;
    lines: readonly AdjustedFinancialLine[];
    snapshots: readonly AdjustmentSnapshot[];
  }>,
): AdjustedFinancials {
  if (input.taxMode !== 'INCLUSIVE')
    throw new Error(
      'Persisted-discount checkout supports tax-inclusive contexts only',
    );
  const lines = [...input.lines].sort((a, b) =>
    a.orderItemId.localeCompare(b.orderItemId),
  );
  const seen = new Set<string>();
  const allocations = new Map<string, number>();
  for (const line of lines) {
    if (!line.orderItemId || seen.has(line.orderItemId))
      throw new Error('Order item IDs must be unique');
    seen.add(line.orderItemId);
  }
  for (const snapshot of input.snapshots) {
    if (
      snapshot.version !== 1 ||
      snapshot.currency !== input.currency ||
      snapshot.financialContextId !== input.financialContextId
    )
      throw new Error('Inconsistent adjustment snapshot');
    const snapshotSeen = new Set<string>();
    for (const allocation of snapshot.allocations) {
      if (snapshotSeen.has(allocation.orderItemId))
        throw new Error('Duplicate allocation in adjustment snapshot');
      snapshotSeen.add(allocation.orderItemId);
      const line = lines.find(
        (candidate) => candidate.orderItemId === allocation.orderItemId,
      );
      if (
        !line ||
        allocation.taxRateBasisPoints !== line.taxRateBasisPoints ||
        !Number.isSafeInteger(allocation.discountMinor) ||
        allocation.discountMinor < 0 ||
        allocation.grossMinor !== decimalToMinor(line.lineTotal)
      )
        throw new Error('Invalid adjustment allocation');
      allocations.set(
        line.orderItemId,
        (allocations.get(line.orderItemId) ?? 0) + allocation.discountMinor,
      );
    }
  }
  const result = lines.map((line) => {
    const originalGrossMinor = decimalToMinor(line.lineTotal);
    const discountMinor = allocations.get(line.orderItemId) ?? 0;
    if (discountMinor > originalGrossMinor)
      throw new Error('Discount exceeds line gross');
    const payableMinor = originalGrossMinor - discountMinor;
    const rate = BigInt(line.taxRateBasisPoints);
    const taxMinor =
      rate === 0n
        ? 0
        : Number(
            (BigInt(payableMinor) * rate + (10000n + rate) / 2n) /
              (10000n + rate),
          );
    return {
      orderItemId: line.orderItemId,
      originalGrossMinor,
      discountMinor,
      payableMinor,
      taxMinor,
    };
  });
  const sum = (key: keyof (typeof result)[number]) =>
    result.reduce((total, line) => total + Number(line[key]), 0);
  return Object.freeze({
    originalGrossMinor: sum('originalGrossMinor'),
    discountMinor: sum('discountMinor'),
    payableMinor: sum('payableMinor'),
    taxMinor: sum('taxMinor'),
    lines: Object.freeze(result.map((line) => Object.freeze({ ...line }))),
  });
}
