import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/** Validates the branch financial context before recording any UPI movement. */
export async function assertUpiEligible(
  tx: Prisma.TransactionClient,
  branchId: string,
) {
  await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT "id" FROM "branches" WHERE "id" = ${branchId} FOR UPDATE
  `);
  const profile = await tx.branchTaxProfileVersion.findFirst({
    where: { branchId, retiredAt: null },
    orderBy: { version: 'desc' },
  });
  const context = profile
    ? { country: profile.country, currency: profile.currency }
    : await tx.branch.findUniqueOrThrow({
        where: { id: branchId },
        select: { country: true, restaurant: { select: { currency: true } } },
      }).then((branch) => ({
        country: branch.country,
        currency: branch.restaurant.currency,
      }));

  if (context.country !== 'IN' || context.currency !== 'INR') {
    throw new BadRequestException(
      'UPI is available only for India (IN) with INR currency',
    );
  }
}
