import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { ConflictException } from '@nestjs/common';

// The high 32 bits reserve a positive bigint range outside the signed int32
// keys used by existing single-key hashtext advisory locks. PostgreSQL keeps
// the two-int advisory-key space separate from this bigint space. A 32-bit
// hash collision only causes unrelated restaurants to wait for each other.
export function restaurantCoordinationKey(restaurantId: string): bigint {
  const digest = createHash('sha256').update(restaurantId, 'utf8').digest();
  return (0x4b4c0001n << 32n) | BigInt(digest.readUInt32BE(0));
}

export async function lockRestaurantFinancialState(
  tx: Prisma.TransactionClient,
  restaurantId: string,
  mode: 'shared' | 'exclusive',
): Promise<void> {
  const key = restaurantCoordinationKey(restaurantId);
  const previous = await tx.$queryRaw<{ value: string }[]>(Prisma.sql`
    SELECT current_setting('lock_timeout') AS value
  `);
  await tx.$queryRaw(
    Prisma.sql`SELECT set_config('lock_timeout', '2000ms', true)`,
  );
  if (mode === 'shared') {
    await tx.$queryRaw(
      Prisma.sql`SELECT 1::int FROM pg_advisory_xact_lock_shared(${key})`,
    );
  } else {
    await tx.$queryRaw(
      Prisma.sql`SELECT 1::int FROM pg_advisory_xact_lock(${key})`,
    );
  }
  await tx.$queryRaw(
    Prisma.sql`SELECT set_config('lock_timeout', ${previous[0].value}, true)`,
  );
}

export async function lockBranchRestaurantFinancialState(
  tx: Prisma.TransactionClient,
  branchId: string,
): Promise<void> {
  const before = await tx.branch.findUniqueOrThrow({
    where: { id: branchId },
    select: { restaurantId: true },
  });
  await lockRestaurantFinancialState(tx, before.restaurantId, 'shared');
  const after = await tx.branch.findUniqueOrThrow({
    where: { id: branchId },
    select: { restaurantId: true },
  });
  if (before.restaurantId !== after.restaurantId) {
    throw new ConflictException('Branch ownership changed. Retry the request.');
  }
}
