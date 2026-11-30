import { BadRequestException } from '@nestjs/common';
import { SettingsService } from './settings.service';

describe('SettingsService currency safety', () => {
  const makeService = (hasFinancialData: boolean) => {
    const findFirst = jest.fn().mockResolvedValue(
      hasFinancialData ? { id: 'financial-record' } : null,
    );
    const update = jest.fn().mockResolvedValue({ id: 'restaurant', currency: 'AUD' });
    const prisma = new Proxy(
      {
        $queryRaw: jest.fn().mockResolvedValue([{ value: '0' }]),
        restaurant: {
          findUnique: jest.fn().mockResolvedValue({
            currency: 'INR',
            defaultCountry: 'IN',
            upiVpa: null,
          }),
          update,
        },
        // No prepared financial operation; only stored monetary data is under test.
        financialProfileCreationIntent: { findFirst: jest.fn().mockResolvedValue(null) },
      },
      {
        get: (target, property) =>
          property in target ? target[property as keyof typeof target] : { findFirst },
      },
    );
    Object.assign(prisma, {
      $transaction: jest.fn((fn: (tx: typeof prisma) => unknown) => fn(prisma)),
    });
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    return { service: new SettingsService(prisma as never, audit as never), update };
  };

  it('allows a currency change before monetary or financial-profile data exists', async () => {
    const { service, update } = makeService(false);

    await expect(
      service.updateRestaurant('restaurant', 'owner', { currency: 'AUD' }),
    ).resolves.toMatchObject({ currency: 'AUD' });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { currency: 'AUD' } }),
    );
  });

  it('locks before reading the currency or checking stored data', async () => {
    const calls: string[] = [];
    const record = jest.fn(async () => { calls.push('guard'); return null; });
    const tx = new Proxy({
      $queryRaw: jest.fn(async () => { calls.push('lock'); return [{ value: '0' }]; }),
      restaurant: {
        findUnique: jest.fn(async () => { calls.push('read'); return { currency: 'INR', defaultCountry: 'IN', upiVpa: null }; }),
        update: jest.fn(async () => { calls.push('update'); return {}; }),
      },
    }, { get: (target, property) => property in target ? target[property as keyof typeof target] : { findFirst: record } });
    const prisma = { $transaction: jest.fn((fn: (value: typeof tx) => unknown) => fn(tx)) };
    const service = new SettingsService(prisma as never, { record: jest.fn() } as never);
    await service.updateRestaurant('restaurant', 'owner', { currency: 'AUD' });
    expect(calls.lastIndexOf('lock')).toBeLessThan(calls.indexOf('read'));
    expect(calls.indexOf('read')).toBeLessThan(calls.indexOf('guard'));
    expect(calls.lastIndexOf('guard')).toBeLessThan(calls.indexOf('update'));
  });

  it('rejects a currency change once stored monetary data exists', async () => {
    const { service, update } = makeService(true);

    await expect(
      service.updateRestaurant('restaurant', 'owner', { currency: 'AUD' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });
});
