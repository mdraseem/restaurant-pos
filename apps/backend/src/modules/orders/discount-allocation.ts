export type DiscountTaxTreatment = 'TAXABLE' | 'GST_FREE';

export interface DiscountAllocationLine {
  orderItemId: string;
  grossMinor: number;
  taxTreatment: DiscountTaxTreatment;
}

export interface DiscountAllocationInput {
  requestedDiscountMinor: number;
  eligibleOrderItemIds: readonly string[];
  lines: readonly DiscountAllocationLine[];
}

export interface DiscountAllocationResultLine extends DiscountAllocationLine {
  discountMinor: number;
}

const assertMinor = (value: number, name: string) => {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative safe integer minor-unit value`);
  }
};

/** Pure, order-independent largest-remainder allocation for immutable line IDs. */
export function allocateDiscountMinorUnits(
  input: DiscountAllocationInput,
): DiscountAllocationResultLine[] {
  assertMinor(input.requestedDiscountMinor, 'requestedDiscountMinor');
  const eligible = new Set(input.eligibleOrderItemIds);
  if (eligible.size !== input.eligibleOrderItemIds.length) throw new Error('eligibleOrderItemIds must be unique');
  const seen = new Set<string>();
  const lines = [...input.lines].sort((a, b) => a.orderItemId.localeCompare(b.orderItemId));
  for (const line of lines) {
    if (!line.orderItemId || seen.has(line.orderItemId)) throw new Error('orderItemId values must be unique');
    seen.add(line.orderItemId); assertMinor(line.grossMinor, `grossMinor for ${line.orderItemId}`);
  }
  for (const id of eligible) if (!seen.has(id)) throw new Error(`eligible order item ${id} is missing`);
  const candidates = lines.filter((line) => eligible.has(line.orderItemId) && line.grossMinor > 0);
  const total = candidates.reduce((sum, line) => sum + BigInt(line.grossMinor), 0n);
  if (BigInt(input.requestedDiscountMinor) > total) throw new Error('requested discount exceeds eligible total');
  if (total === 0n && input.requestedDiscountMinor > 0) throw new Error('requested discount exceeds eligible total');
  const requested = BigInt(input.requestedDiscountMinor);
  const base = new Map<string, bigint>();
  let allocated = 0n;
  const remainders = candidates.map((line) => {
    const numerator = requested * BigInt(line.grossMinor);
    const share = numerator / total;
    allocated += share; base.set(line.orderItemId, share);
    return { id: line.orderItemId, remainder: numerator % total };
  }).sort((a, b) => b.remainder === a.remainder ? a.id.localeCompare(b.id) : b.remainder > a.remainder ? 1 : -1);
  for (let i = 0n; i < requested - allocated; i++) base.set(remainders[Number(i)].id, (base.get(remainders[Number(i)].id) ?? 0n) + 1n);
  return lines.map((line) => ({ ...line, discountMinor: Number(base.get(line.orderItemId) ?? 0n) }));
}
