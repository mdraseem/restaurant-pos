import { BadRequestException } from '@nestjs/common';
import { TaxProfilesService } from './tax-profiles.service';
import { autoPrepareIntents, createIntentStore } from './tax-profiles.test-helpers';

describe('TaxProfilesService currency consistency', () => {
  it('rejects a branch profile whose currency differs from its restaurant', async () => {
    const intents = createIntentStore();
    const tx = {
      financialProfileCreationIntent: intents.delegate,
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'branch', value: '0' }]),
      branch: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          financialProfileRevision: 0,
          restaurantId: 'restaurant',
          restaurant: { currency: 'INR' },
        }),
      },
      branchTaxProfileVersion: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const prisma = { $transaction: jest.fn((callback) => callback(tx)) };
    const service = autoPrepareIntents(
      new TaxProfilesService(prisma as never, {} as never),
      intents,
    );

    await expect(
      service.createAndActivate('branch', 'owner', {
        expectedRevision: 0, operationId: 'a121a00f-512f-4967-a78d-9f3e060ec62f',
        country: 'AU', currency: 'AUD', locale: 'en-AU', timezone: 'Australia/Sydney',
        taxRegime: 'AU_GST', taxMode: 'INCLUSIVE', taxRegistered: false,
        issuancePolicy: 'ON_FINAL_SETTLEMENT', cashRoundingEnabled: false,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
