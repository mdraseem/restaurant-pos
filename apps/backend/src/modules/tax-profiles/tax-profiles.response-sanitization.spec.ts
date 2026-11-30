import { ConflictException } from '@nestjs/common';
import { taxProfileCreateSchema } from '@nodedr-restaurant/types';
import { buildOrderFinancialProfileSnapshot } from './tax-profile.snapshot';
import { profilePayloadHash, TaxProfilesService } from './tax-profiles.service';
import { autoPrepareIntents, createIntentStore } from './tax-profiles.test-helpers';

const operationId = 'a121a00f-512f-4967-a78d-9f3e060ec62f';
const payload = taxProfileCreateSchema.parse({
  expectedRevision: 0,
  operationId,
  country: 'AU',
  currency: 'AUD',
  locale: 'en-AU',
  timezone: 'Australia/Melbourne',
  taxRegime: 'AU_GST',
  taxMode: 'INCLUSIVE',
  taxRegistered: true,
  taxIdentifierType: 'ABN',
  taxIdentifier: '51824753556',
  supplierLegalName: 'Example Supplier Pty Ltd',
  supplierTradingName: 'Example Kitchen',
  standardTaxRate: 10,
  issuancePolicy: 'ON_FINAL_SETTLEMENT',
  cashRoundingEnabled: true,
  cashRoundingIncrement: 0.05,
});

function profile(overrides: Record<string, unknown> = {}) {
  return {
    id: 'profile-1',
    branchId: 'branch-1',
    version: 1,
    country: 'AU',
    currency: 'AUD',
    locale: 'en-AU',
    timezone: 'Australia/Melbourne',
    taxRegime: 'AU_GST',
    taxMode: 'INCLUSIVE',
    taxRegistered: true,
    taxIdentifierType: 'ABN',
    taxIdentifier: '51824753556',
    supplierLegalName: 'Example Supplier Pty Ltd',
    supplierTradingName: 'Example Kitchen',
    standardTaxRate: '10',
    issuancePolicy: 'ON_FINAL_SETTLEMENT',
    cashRoundingEnabled: true,
    cashRoundingIncrement: '0.05',
    effectiveAt: new Date('2026-11-26T00:00:00.000Z'),
    retiredAt: null as Date | null,
    createdAt: new Date('2026-11-26T00:00:00.000Z'),
    createOperationId: operationId,
    createPayloadHash: profilePayloadHash(payload),
    ...overrides,
  };
}

function fixture(
  options: {
    revision?: number;
    current?: ReturnType<typeof profile> | null;
    history?: ReturnType<typeof profile>[];
    replay?: ReturnType<typeof profile> | null;
    target?: ReturnType<typeof profile> | null;
  } = {},
) {
  const current = options.current === undefined ? profile() : options.current;
  const intents = createIntentStore();
  const tx = {
    financialProfileCreationIntent: intents.delegate,
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'branch-1', value: '0' }]),
    branch: {
      findUnique: jest.fn().mockResolvedValue({
        financialProfileRevision: options.revision ?? 0,
        taxProfileVersions: current ? [current] : [],
      }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        financialProfileRevision: options.revision ?? 0,
        restaurant: { currency: 'AUD' },
        restaurantId: 'restaurant',
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    branchTaxProfileVersion: {
      findFirst: jest.fn().mockResolvedValue(current),
      findMany: jest.fn().mockResolvedValue(
        options.history ?? [
          profile(),
          profile({
            id: 'profile-2',
            version: 2,
            createOperationId: 'f121a00f-512f-4967-a78d-9f3e060ec62f',
          }),
        ],
      ),
      findUnique: jest
        .fn()
        .mockImplementation(({ where }: { where: Record<string, unknown> }) =>
          Promise.resolve(
            'branchId_createOperationId' in where
              ? (options.replay ?? null)
              : (options.target ?? current),
          ),
        ),
      aggregate: jest.fn().mockResolvedValue({ _max: { version: 1 } }),
      create: jest
        .fn()
        .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve(
            profile({
              ...data,
              id: 'profile-created',
              version: 2,
              retiredAt: null,
            }),
          ),
        ),
      update: jest
        .fn()
        .mockImplementation(
          ({
            where,
            data,
          }: {
            where: { id: string };
            data: Record<string, unknown>;
          }) =>
            Promise.resolve(
              profile({
                ...(options.target ?? current),
                ...data,
                id: where.id,
              }),
            ),
        ),
    },
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const prisma = {
    branchTaxProfileVersion: {
      findFirst: jest.fn().mockResolvedValue(current),
      findMany: jest.fn().mockResolvedValue(options.history ?? [profile()]),
    },
    $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) =>
      callback(tx),
    ),
  };
  return {
    service: autoPrepareIntents(
      new TaxProfilesService(prisma as never, audit as never),
      intents,
    ),
    prisma,
    tx,
    audit,
  };
}

function expectSanitized(value: Record<string, unknown>) {
  expect(value).not.toHaveProperty('createOperationId');
  expect(value).not.toHaveProperty('createPayloadHash');
  expect(value.id).toBeDefined();
  expect(value.branchId).toBe('branch-1');
  expect(value.version).toBeDefined();
  expect(value.effectiveAt).toEqual(new Date('2026-11-26T00:00:00.000Z'));
  expect(value.createdAt).toEqual(new Date('2026-11-26T00:00:00.000Z'));
  expect(value).toHaveProperty('retiredAt');
  expect(value).toMatchObject({
    country: 'AU',
    currency: 'AUD',
    locale: 'en-AU',
    timezone: 'Australia/Melbourne',
    taxRegime: 'AU_GST',
    taxMode: 'INCLUSIVE',
    taxRegistered: true,
    taxIdentifierType: 'ABN',
    taxIdentifier: '51824753556',
    supplierLegalName: 'Example Supplier Pty Ltd',
    supplierTradingName: 'Example Kitchen',
    issuancePolicy: 'ON_FINAL_SETTLEMENT',
    cashRoundingEnabled: true,
  });
  expect(Number(value.standardTaxRate)).toBe(10);
  expect(Number(value.cashRoundingIncrement)).toBe(0.05);
}

describe('financial profile API response sanitization', () => {
  it('sanitizes current-profile and current-state responses while retaining revision and authorized fields', async () => {
    const f = fixture({ revision: 7 });
    const current = await f.service.getCurrent('branch-1');
    expectSanitized(current!);

    const state = await f.service.getCurrentState('branch-1');
    expect(state.revision).toBe(7);
    expectSanitized(state.profile!);
  });

  it('keeps revision when current state has no profile', async () => {
    const f = fixture({ revision: 0, current: null });
    await expect(f.service.getCurrentState('branch-1')).resolves.toEqual({
      profile: null,
      revision: 0,
    });
  });

  it('sanitizes every object in version history', async () => {
    const f = fixture({
      history: [profile(), profile({ id: 'profile-2', version: 2 })],
    });
    const versions = await f.service.list('branch-1');
    expect(versions).toHaveLength(2);
    versions.forEach((version) => expectSanitized(version));
  });

  it('sanitizes successful creation and identical replay responses', async () => {
    const created = fixture({ current: null });
    const creationResponse = await created.service.createAndActivate(
      'branch-1',
      'user-1',
      payload,
    );
    expectSanitized(creationResponse);
    expect(creationResponse.retiredAt).toBeNull();

    const retired = profile({
      retiredAt: new Date('2026-11-27T00:00:00.000Z'),
    });
    const replay = fixture({ revision: 3, replay: retired });
    const replayResponse = await replay.service.createAndActivate(
      'branch-1',
      'user-1',
      payload,
    );
    expectSanitized(replayResponse);
    expect(replayResponse.retiredAt).toEqual(retired.retiredAt);
    expect(replay.tx.branchTaxProfileVersion.update).not.toHaveBeenCalled();
    expect(replay.tx.branchTaxProfileVersion.create).not.toHaveBeenCalled();
    expect(replay.tx.branch.update).not.toHaveBeenCalled();
    expect(replay.audit.record).not.toHaveBeenCalled();
  });

  it('sanitizes historical activation and already-active no-op responses', async () => {
    const historical = fixture({
      revision: 2,
      current: profile({ id: 'profile-2', version: 2 }),
      target: profile({ retiredAt: new Date('2026-11-26T12:00:00.000Z') }),
    });
    const activated = await historical.service.activate(
      'branch-1',
      1,
      'user-1',
      2,
    );
    expectSanitized(activated);
    expect(activated.retiredAt).toBeNull();

    const alreadyActive = fixture({ revision: 1, target: profile() });
    const noOpResponse = await alreadyActive.service.activate(
      'branch-1',
      1,
      'user-1',
      1,
    );
    expectSanitized(noOpResponse);
    expect(alreadyActive.tx.branch.update).not.toHaveBeenCalled();
    expect(alreadyActive.audit.record).not.toHaveBeenCalled();
  });

  it('does not put operation metadata into conflict responses or order snapshots', async () => {
    const conflict = fixture({
      replay: profile({ createPayloadHash: 'different-secret-hash' }),
    });
    let error: unknown;
    try {
      await conflict.service.createAndActivate('branch-1', 'user-1', payload);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ConflictException);
    const response = (error as ConflictException).getResponse();
    expect(JSON.stringify(response)).not.toContain('different-secret-hash');
    expect(JSON.stringify(response)).not.toContain(operationId);

    const snapshot = buildOrderFinancialProfileSnapshot(
      profile() as never,
    ) as Record<string, unknown>;
    expect(snapshot).not.toHaveProperty('createOperationId');
    expect(snapshot).not.toHaveProperty('createPayloadHash');
  });
});
