import { ConflictException } from '@nestjs/common';
import {
  taxProfileActivateSchema,
  taxProfileCreateSchema,
} from '@nodedr-restaurant/types';
import { TaxProfilesController } from './tax-profiles.controller';
import { profilePayloadHash, TaxProfilesService } from './tax-profiles.service';
import { autoPrepareIntents, createIntentStore } from './tax-profiles.test-helpers';

const dto = taxProfileCreateSchema.parse({
  expectedRevision: 0,
  operationId: 'a121a00f-512f-4967-a78d-9f3e060ec62f',
  country: 'AU',
  currency: 'AUD',
  locale: 'en-AU',
  timezone: 'Australia/Melbourne',
  taxRegime: 'AU_GST',
  taxMode: 'INCLUSIVE',
  taxRegistered: false,
  issuancePolicy: 'ON_FINAL_SETTLEMENT',
  cashRoundingEnabled: false,
});

function fixture(revision = 0) {
  const events: string[] = [];
  const profile = {
    id: 'profile',
    version: 1,
    country: 'AU',
    currency: 'AUD',
    taxRegime: 'AU_GST',
    taxMode: 'INCLUSIVE',
    taxRegistered: false,
    taxIdentifier: null,
    issuancePolicy: 'ON_FINAL_SETTLEMENT',
    cashRoundingEnabled: false,
    retiredAt: null,
    createOperationId: dto.operationId,
    createPayloadHash: profilePayloadHash(dto),
  };
  const intents = createIntentStore();
  const tx = {
    financialProfileCreationIntent: intents.delegate,
    $queryRaw: jest.fn(() => {
      events.push('lock');
      return Promise.resolve([{ id: 'branch', value: '0' }]);
    }),
    branch: {
      findUniqueOrThrow: jest.fn(() => {
        events.push('branch');
        return Promise.resolve({
          financialProfileRevision: revision,
          restaurantId: 'restaurant',
          restaurant: { currency: 'AUD' },
        });
      }),
      findUnique: jest.fn().mockResolvedValue({
        financialProfileRevision: revision,
        taxProfileVersions: [],
      }),
      update: jest.fn(() => {
        events.push('revision');
        return Promise.resolve({});
      }),
    },
    branchTaxProfileVersion: {
      findUnique: jest.fn(() => {
        events.push('lookup');
        return Promise.resolve(null as typeof profile | null);
      }),
      findFirst: jest.fn().mockResolvedValue(null),
      aggregate: jest.fn().mockResolvedValue({ _max: { version: 0 } }),
      update: jest.fn().mockResolvedValue(profile),
      create: jest.fn(() => {
        events.push('create');
        return Promise.resolve(profile);
      }),
    },
  };
  const audit = {
    record: jest.fn(() => {
      events.push('audit');
      return Promise.resolve();
    }),
  };
  const prisma = {
    branchTaxProfileVersion: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ ...profile, issuancePolicy: 'ON_SUPPLY' }),
      findMany: jest
        .fn()
        .mockResolvedValue([{ ...profile, issuancePolicy: 'ON_SUPPLY' }]),
    },
    $transaction: jest.fn((callback: (value: typeof tx) => Promise<unknown>) =>
      callback(tx),
    ),
  };
  return {
    tx,
    audit,
    events,
    profile,
    prisma,
    service: autoPrepareIntents(
      new TaxProfilesService(prisma as never, audit as never),
      intents,
    ),
  };
}

describe('financial profile concurrency', () => {
  it('keeps unsupported profiles readable and sanitizes current and history', async () => {
    const f = fixture();
    const current = await f.service.getCurrent('branch');
    const history = await f.service.list('branch');
    expect(current).toMatchObject({ issuancePolicy: 'ON_SUPPLY' });
    expect(current).not.toHaveProperty('createOperationId');
    expect(current).not.toHaveProperty('createPayloadHash');
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ issuancePolicy: 'ON_SUPPLY' });
    expect(history[0]).not.toHaveProperty('createOperationId');
    expect(history[0]).not.toHaveProperty('createPayloadHash');
  });
  it.each([
    ['ON_SUPPLY', 'INCLUSIVE'],
    ['MANUAL_AUTHORIZED', 'INCLUSIVE'],
    ['ON_FINAL_SETTLEMENT', 'EXCLUSIVE'],
  ] as const)(
    'rejects unsupported creation %s / %s without writes',
    async (issuancePolicy, taxMode) => {
      const f = fixture();
      await expect(
        f.service.createAndActivate('branch', 'user', {
          ...dto,
          issuancePolicy,
          taxMode,
        }),
      ).rejects.toMatchObject({
        status: 400,
        response: { code: 'FINANCIAL_PROFILE_ISSUANCE_UNSUPPORTED' },
      });
      expect(f.tx.branchTaxProfileVersion.create).not.toHaveBeenCalled();
      expect(f.tx.branchTaxProfileVersion.update).not.toHaveBeenCalled();
      expect(f.tx.branch.update).not.toHaveBeenCalled();
      expect(f.audit.record).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['ON_SUPPLY', 'INCLUSIVE'],
    ['MANUAL_AUTHORIZED', 'INCLUSIVE'],
    ['ON_FINAL_SETTLEMENT', 'EXCLUSIVE'],
  ] as const)(
    'rejects unsupported retired activation %s / %s without writes',
    async (issuancePolicy, taxMode) => {
      const f = fixture(1);
      f.tx.branchTaxProfileVersion.findUnique.mockResolvedValue({
        ...f.profile,
        issuancePolicy,
        taxMode,
        retiredAt: new Date(),
      } as never);
      await expect(
        f.service.activate('branch', 1, 'user', 1),
      ).rejects.toMatchObject({
        status: 400,
        response: { code: 'FINANCIAL_PROFILE_ISSUANCE_UNSUPPORTED' },
      });
      expect(f.tx.branchTaxProfileVersion.update).not.toHaveBeenCalled();
      expect(f.tx.branch.update).not.toHaveBeenCalled();
      expect(f.audit.record).not.toHaveBeenCalled();
    },
  );

  it('replays a previously committed unsupported retired profile without writes', async () => {
    const f = fixture(3);
    const request = { ...dto, issuancePolicy: 'ON_SUPPLY' as const };
    f.tx.branchTaxProfileVersion.findUnique.mockResolvedValue({
      ...f.profile,
      issuancePolicy: request.issuancePolicy,
      createPayloadHash: profilePayloadHash(request),
      retiredAt: new Date(),
    } as never);
    const result = await f.service.createAndActivate('branch', 'user', request);
    expect(result.retiredAt).not.toBeNull();
    expect(result).not.toHaveProperty('createPayloadHash');
    expect(f.tx.branchTaxProfileVersion.create).not.toHaveBeenCalled();
    expect(f.tx.branchTaxProfileVersion.update).not.toHaveBeenCalled();
    expect(f.tx.branch.update).not.toHaveBeenCalled();
    expect(f.audit.record).not.toHaveBeenCalled();
  });

  it('keeps matching already-active unsupported profiles as no-ops and rejects stale revisions', async () => {
    const f = fixture(1);
    f.tx.branchTaxProfileVersion.findUnique.mockResolvedValue({
      ...f.profile,
      issuancePolicy: 'ON_SUPPLY',
    });
    await expect(
      f.service.activate('branch', 1, 'user', 1),
    ).resolves.toMatchObject({ issuancePolicy: 'ON_SUPPLY' });
    await expect(
      f.service.activate('branch', 1, 'user', 0),
    ).rejects.toMatchObject({
      response: { code: 'FINANCIAL_PROFILE_REVISION_CONFLICT' },
    });
    expect(f.tx.branchTaxProfileVersion.update).not.toHaveBeenCalled();
    expect(f.tx.branch.update).not.toHaveBeenCalled();
    expect(f.audit.record).not.toHaveBeenCalled();
  });
  it('creates at revision zero with lock, lookup and check before writes', async () => {
    const f = fixture();
    const result = await f.service.createAndActivate('branch', 'user', dto);
    expect(f.events).toEqual([
      'branch',
      'lock',
      'lock',
      'lock',
      'lock',
      'lock',
      'branch',
      'lookup',
      'branch',
      'branch',
      'create',
      'revision',
      'audit',
    ]);
    expect(result).not.toHaveProperty('createPayloadHash');
    expect(f.tx.branchTaxProfileVersion.findUnique).toHaveBeenCalledWith({
      where: {
        branchId_createOperationId: {
          branchId: 'branch',
          createOperationId: dto.operationId,
        },
      },
    });
  });

  it('creates a matching replacement and retires the previous profile', async () => {
    const f = fixture(1);
    f.tx.branchTaxProfileVersion.findFirst.mockResolvedValue({
      id: 'old',
      version: 1,
    });
    f.tx.branchTaxProfileVersion.aggregate.mockResolvedValue({
      _max: { version: 1 },
    });
    await f.service.createAndActivate('branch', 'user', {
      ...dto,
      expectedRevision: 1,
    });
    expect(f.tx.branchTaxProfileVersion.update).toHaveBeenCalledTimes(1);
    expect(f.tx.branch.update).toHaveBeenCalledTimes(1);
  });

  it('does not mutate when restaurant coordination fails', async () => {
    const f = fixture();
    f.tx.$queryRaw.mockRejectedValueOnce(new Error('coordination failed'));
    await expect(
      f.service.createAndActivate('branch', 'user', dto),
    ).rejects.toThrow('coordination failed');
    expect(f.tx.branchTaxProfileVersion.findUnique).not.toHaveBeenCalled();
    expect(f.tx.branchTaxProfileVersion.create).not.toHaveBeenCalled();
    expect(f.tx.branch.update).not.toHaveBeenCalled();
    expect(f.audit.record).not.toHaveBeenCalled();
  });

  it('rejects ownership changes before looking up a prior operation', async () => {
    const f = fixture();
    f.tx.branch.findUniqueOrThrow
      .mockResolvedValueOnce({ restaurantId: 'restaurant-a' } as never)
      .mockResolvedValueOnce({ restaurantId: 'restaurant-b' } as never);
    await expect(
      f.service.createAndActivate('branch', 'user', dto),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(f.tx.branchTaxProfileVersion.findUnique).not.toHaveBeenCalled();
    expect(f.tx.branchTaxProfileVersion.create).not.toHaveBeenCalled();
    expect(f.audit.record).not.toHaveBeenCalled();
  });

  it('rejects stale revisions before any mutation', async () => {
    const f = fixture(2);
    await expect(
      f.service.createAndActivate('branch', 'user', dto),
    ).rejects.toMatchObject({
      response: { code: 'FINANCIAL_PROFILE_REVISION_CONFLICT' },
    });
    expect(f.tx.branchTaxProfileVersion.create).not.toHaveBeenCalled();
    expect(f.tx.branchTaxProfileVersion.update).not.toHaveBeenCalled();
    expect(f.tx.branch.update).not.toHaveBeenCalled();
    expect(f.audit.record).not.toHaveBeenCalled();
  });

  it('requires a matching prepared intent before any mutation', async () => {
    const f = fixture();
    // Bypass autoPrepareIntents: nothing has been prepared for this operation.
    const service = new TaxProfilesService(f.prisma as never, f.audit as never);
    await expect(
      service.createAndActivate('branch', 'user', dto),
    ).rejects.toMatchObject({
      response: { code: 'FINANCIAL_INTENT_REQUIRED' },
    });
    expect(f.tx.branchTaxProfileVersion.create).not.toHaveBeenCalled();
    expect(f.tx.branchTaxProfileVersion.update).not.toHaveBeenCalled();
    expect(f.tx.branch.update).not.toHaveBeenCalled();
    expect(f.audit.record).not.toHaveBeenCalled();
  });

  it('replays a retired original before revision checks without mutation', async () => {
    const f = fixture(3);
    f.tx.branchTaxProfileVersion.findUnique.mockResolvedValue({
      ...f.profile,
      retiredAt: new Date(),
    } as never);
    const result = await f.service.createAndActivate('branch', 'user', dto);
    expect(result.retiredAt).not.toBeNull();
    expect(result).not.toHaveProperty('createOperationId');
    expect(f.tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      f.tx.branchTaxProfileVersion.findUnique.mock.invocationCallOrder[0],
    );
    expect(f.tx.branch.findUniqueOrThrow).toHaveBeenCalledTimes(2);
    expect(f.audit.record).not.toHaveBeenCalled();
    expect(f.tx.branch.update).not.toHaveBeenCalled();
    expect(f.tx.branchTaxProfileVersion.update).not.toHaveBeenCalled();
  });

  it('rejects reuse of an operation ID for a changed payload', async () => {
    const f = fixture();
    f.tx.branchTaxProfileVersion.findUnique.mockResolvedValue(f.profile);
    await expect(
      f.service.createAndActivate('branch', 'user', {
        ...dto,
        locale: 'en-GB',
      }),
    ).rejects.toMatchObject({
      response: { code: 'FINANCIAL_PROFILE_OPERATION_CONFLICT' },
    });
    expect(f.tx.branchTaxProfileVersion.create).not.toHaveBeenCalled();
  });

  it('rejects revision overflow before writes', async () => {
    const f = fixture(2147483647);
    await expect(
      f.service.createAndActivate('branch', 'user', {
        ...dto,
        expectedRevision: 2147483647,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(f.tx.branchTaxProfileVersion.create).not.toHaveBeenCalled();
  });

  it('rejects an already-active target when its revision is stale, including ABA', async () => {
    const f = fixture(3);
    f.tx.branchTaxProfileVersion.findUnique.mockResolvedValue(f.profile);
    await expect(
      f.service.activate('branch', 1, 'user', 1),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(f.tx.branchTaxProfileVersion.findUnique).not.toHaveBeenCalled();
  });

  it('does not advance or audit an already-active target', async () => {
    const f = fixture(1);
    f.tx.branchTaxProfileVersion.findUnique.mockResolvedValue(f.profile);
    await f.service.activate('branch', 1, 'user', 1);
    expect(f.tx.branch.update).not.toHaveBeenCalled();
    expect(f.audit.record).not.toHaveBeenCalled();
  });

  it('increments and audits a historical activation', async () => {
    const f = fixture(2);
    f.tx.branchTaxProfileVersion.findUnique.mockResolvedValue({
      ...f.profile,
      retiredAt: new Date(),
    } as never);
    await f.service.activate('branch', 1, 'user', 2);
    expect(f.tx.branch.update).toHaveBeenCalledTimes(1);
    expect(f.audit.record).toHaveBeenCalledTimes(1);
  });

  it('propagates audit failure rather than reporting success', async () => {
    const f = fixture();
    f.audit.record.mockRejectedValue(new Error('audit failure'));
    await expect(
      f.service.createAndActivate('branch', 'user', dto),
    ).rejects.toThrow('audit failure');
  });

  it('rejects a competing request after a prior operation advances revision', async () => {
    const f = fixture();
    await f.service.createAndActivate('branch', 'user', dto);
    f.tx.branch.findUniqueOrThrow.mockResolvedValue({
      financialProfileRevision: 1,
      restaurantId: 'restaurant',
      restaurant: { currency: 'AUD' },
    });
    await expect(
      f.service.createAndActivate('branch', 'user', {
        ...dto,
        operationId: 'f121a00f-512f-4967-a78d-9f3e060ec62f',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(f.tx.branchTaxProfileVersion.create).toHaveBeenCalledTimes(1);
    expect(f.audit.record).toHaveBeenCalledTimes(1);
  });

  it('reads null profile and revision zero in a repeatable-read transaction', async () => {
    const f = fixture();
    await expect(f.service.getCurrentState('branch')).resolves.toEqual({
      profile: null,
      revision: 0,
    });
    expect(f.prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'RepeatableRead',
    });
  });

  it('requires branch authorization before invoking creation or replay', async () => {
    const createAndActivate = jest.fn();
    const access = {
      assertAssignedAccess: jest.fn().mockRejectedValue(new Error('denied')),
    };
    const controller = new TaxProfilesController(
      { createAndActivate } as never,
      access as never,
    );
    await expect(
      controller.create(
        { id: 'user', restaurantId: 'restaurant' } as never,
        'branch',
        dto,
      ),
    ).rejects.toThrow('denied');
    expect(createAndActivate).not.toHaveBeenCalled();
  });
});

describe('profile creation contract', () => {
  it.each([
    ['expectedRevision', 1],
    ['country', 'IN'],
    ['currency', 'INR'],
    ['locale', 'en-IN'],
    ['timezone', 'Asia/Kolkata'],
    ['taxRegime', 'INDIA_GST'],
    ['taxMode', 'EXCLUSIVE'],
    ['taxRegistered', true],
    ['taxIdentifierType', 'ABN'],
    ['taxIdentifier', '51824753556'],
    ['supplierLegalName', 'Supplier'],
    ['supplierTradingName', 'Trading'],
    ['standardTaxRate', 0],
    ['issuancePolicy', 'ON_SUPPLY'],
    ['cashRoundingEnabled', true],
    ['cashRoundingIncrement', 0.05],
  ])('includes %s in the canonical hash', (field, value) => {
    expect(profilePayloadHash({ ...dto, [field]: value })).not.toBe(
      profilePayloadHash(dto),
    );
  });

  it('ignores property order and preserves null, zero and false', () => {
    const reordered = Object.fromEntries(Object.entries(dto).reverse());
    const parsed = taxProfileCreateSchema.parse(reordered);
    expect(profilePayloadHash(parsed)).toBe(profilePayloadHash(dto));
    expect(profilePayloadHash({ ...dto, standardTaxRate: null })).toBe(
      profilePayloadHash(dto),
    );
    expect(profilePayloadHash({ ...dto, standardTaxRate: 0 })).not.toBe(
      profilePayloadHash(dto),
    );
    expect(profilePayloadHash({ ...dto, taxRegistered: true })).not.toBe(
      profilePayloadHash(dto),
    );
  });
  it('canonicalizes normalized input and includes financial fields', () => {
    const normalized = taxProfileCreateSchema.parse({
      ...dto,
      country: 'au',
      currency: 'aud',
      locale: ' en-AU ',
    });
    expect(profilePayloadHash(normalized)).toBe(profilePayloadHash(dto));
    expect(profilePayloadHash({ ...dto, standardTaxRate: 0 })).not.toBe(
      profilePayloadHash(dto),
    );
    expect(profilePayloadHash({ ...dto, taxRegistered: true })).not.toBe(
      profilePayloadHash(dto),
    );
    expect(profilePayloadHash({ ...dto, expectedRevision: 1 })).not.toBe(
      profilePayloadHash(dto),
    );
    expect(
      profilePayloadHash({
        ...dto,
        operationId: 'f121a00f-512f-4967-a78d-9f3e060ec62f',
      }),
    ).toBe(profilePayloadHash(dto));
  });

  it.each([undefined, null, -1, 0.5, '1', Infinity, 2147483648])(
    'rejects invalid revision %s',
    (expectedRevision) => {
      expect(
        taxProfileCreateSchema.safeParse({ ...dto, expectedRevision }).success,
      ).toBe(false);
      expect(
        taxProfileActivateSchema.safeParse({ expectedRevision }).success,
      ).toBe(false);
    },
  );

  it.each([undefined, null, '', 'not-a-uuid'])(
    'rejects invalid operation ID %s',
    (operationId) => {
      expect(
        taxProfileCreateSchema.safeParse({ ...dto, operationId }).success,
      ).toBe(false);
    },
  );
});
