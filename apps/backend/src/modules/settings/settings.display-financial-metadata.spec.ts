import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { SettingsService } from './settings.service';

const restaurant = {
  id: 'restaurant-1',
  name: 'India Restaurant',
  currency: 'INR',
  timezone: 'Asia/Kolkata',
  defaultCountry: 'IN',
  loyaltyPointValue: '1',
};

const legacyBranch: Record<string, unknown> = {
  id: 'branch-1',
  name: 'Main',
  country: 'IN',
  taxRegime: 'INDIA_GST',
  taxMode: 'EXCLUSIVE',
  taxLabel: null,
  taxId: '27ABCDE1234F1Z5',
  gstNumber: '27ABCDE1234F1Z5',
  taxProfileVersions: [],
};

function build(branch: Record<string, unknown> = legacyBranch) {
  const prisma = {
    restaurant: { findUnique: jest.fn().mockResolvedValue(restaurant) },
    branch: { findFirst: jest.fn().mockResolvedValue(branch) },
  };
  const service = new SettingsService(prisma as never, {} as never);
  return { service, prisma };
}

describe('SettingsService display financial metadata', () => {
  it('uses an active Australian profile instead of conflicting legacy branch settings', async () => {
    const { service } = build({
      ...legacyBranch,
      taxProfileVersions: [
        {
          country: 'AU',
          currency: 'AUD',
          locale: 'en-AU',
          timezone: 'Australia/Melbourne',
          taxRegime: 'AU_GST',
          taxMode: 'INCLUSIVE',
          standardTaxRate: '10',
        },
      ],
    });

    const result = await service.getDisplay('restaurant-1', 'branch-1');

    expect(result.branch.financialProfile).toEqual({
      country: 'AU',
      currency: 'AUD',
      locale: 'en-AU',
      timezone: 'Australia/Melbourne',
      taxRegime: 'AU_GST',
      taxMode: 'INCLUSIVE',
      taxLabel: 'GST',
    });
    expect(result.restaurant).toBe(restaurant);
  });

  it('preserves active Indian profile metadata and its tax mode', async () => {
    const { service } = build({
      ...legacyBranch,
      taxMode: 'EXCLUSIVE',
      taxProfileVersions: [
        {
          country: 'IN',
          currency: 'INR',
          locale: 'en-IN',
          timezone: 'Asia/Kolkata',
          taxRegime: 'INDIA_GST',
          taxMode: 'INCLUSIVE',
          standardTaxRate: '5',
        },
      ],
    });

    await expect(
      service.getDisplay('restaurant-1', 'branch-1'),
    ).resolves.toMatchObject({
      branch: {
        financialProfile: {
          currency: 'INR',
          taxRegime: 'INDIA_GST',
          taxMode: 'INCLUSIVE',
          taxLabel: 'GST',
        },
      },
    });
  });

  it('keeps financialProfile null for a legacy branch and retains its custom label', async () => {
    const { service } = build({
      ...legacyBranch,
      taxRegime: 'CUSTOM',
      taxLabel: 'Service Tax',
    });

    const result = await service.getDisplay('restaurant-1', 'branch-1');

    expect(result.branch).toMatchObject({
      taxRegime: 'CUSTOM',
      taxLabel: 'Service Tax',
      financialProfile: null,
    });
  });

  it('rejects an invalid active profile instead of falling back to legacy metadata', async () => {
    const { service } = build({
      ...legacyBranch,
      taxProfileVersions: [
        {
          country: 'AU',
          currency: 'AUD',
          locale: 'en-AU',
          timezone: 'Australia/Melbourne',
          taxRegime: 'AU_GST',
          taxMode: 'INCLUSIVE',
          standardTaxRate: 'invalid',
        },
      ],
    });

    await expect(
      service.getDisplay('restaurant-1', 'branch-1'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('keeps restaurant and branch isolation in the existing branch query', async () => {
    const { service, prisma } = build();

    await service.getDisplay('restaurant-1', 'branch-1');

    expect(prisma.branch.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'branch-1', restaurantId: 'restaurant-1' },
      }),
    );
  });

  it('preserves the existing not-found behavior', async () => {
    const { service, prisma } = build();
    prisma.branch.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.getDisplay('restaurant-1', 'branch-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
