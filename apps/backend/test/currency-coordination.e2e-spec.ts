import { PrismaClient, type Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { InventoryService } from '../src/modules/inventory/inventory.service';
import { SettingsService } from '../src/modules/settings/settings.service';
import { AuditService } from '../src/audit/audit.service';
import { TaxProfilesService } from '../src/modules/tax-profiles/tax-profiles.service';
import {
  lockBranchRestaurantFinancialState,
  lockRestaurantFinancialState,
  restaurantCoordinationKey,
} from '../src/common/financial/restaurant-coordination';

// This suite is outside src and is excluded from the ordinary unit command.
// It is for the explicitly designated disposable database only.
function guardedUrl(): string {
  if (process.env.CUR3_DISPOSABLE_DATABASE !== 'confirmed') {
    throw new Error('CUR3_DISPOSABLE_DATABASE must be explicitly confirmed');
  }
  const value = process.env.DATABASE_URL;
  if (!value) throw new Error('DATABASE_URL is required');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Invalid CUR.3 database URL');
  }
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    url.hostname !== '127.0.0.1' ||
    url.port !== '5432' ||
    url.pathname !== '/kitchnlive_settlement_concurrency' ||
    url.searchParams.getAll('schema').length !== 1 ||
    url.searchParams.get('schema') !== 'public' ||
    [...url.searchParams.keys()].some((key) => key !== 'schema')
  ) {
    throw new Error(
      'Refusing to use a database outside the designated CUR.3 target',
    );
  }
  return value;
}

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

async function waitForBlockedBackend(
  prisma: PrismaClient,
  pid: number,
  timeoutMs = 1500,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const rows = await prisma.$queryRaw<
      { blocked: boolean }[]
    >`SELECT cardinality(pg_blocking_pids(${pid})) > 0 AS blocked`;
    if (rows[0]?.blocked) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error(`Backend ${pid} did not reach the lock barrier`);
}

describe('CUR.3 restaurant advisory coordination', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    const url = guardedUrl();
    prisma = new PrismaClient({ datasources: { db: { url } } });
    const rows = await prisma.$queryRaw<
      { database: string; schema: string; host: string; port: number }[]
    >`
      SELECT current_database() AS database, current_schema() AS schema,
             host(inet_server_addr()) AS host, inet_server_port() AS port
    `;
    if (
      rows[0]?.database !== 'kitchnlive_settlement_concurrency' ||
      rows[0]?.schema !== 'public' ||
      rows[0]?.host !== '127.0.0.1' ||
      rows[0]?.port !== 5432
    ) {
      await prisma.$disconnect();
      throw new Error(
        'Connected database identity does not match the CUR.3 target',
      );
    }
  });

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  it('allows concurrent shared locks for the same restaurant', async () => {
    const acquired = gate();
    const release = gate();
    const first = prisma.$transaction(async (tx) => {
      await lockRestaurantFinancialState(tx, 'cur3-restaurant-a', 'shared');
      acquired.release();
      await release.promise;
    });
    try {
      await acquired.promise;
      await prisma.$transaction(async (tx) => {
        await lockRestaurantFinancialState(tx, 'cur3-restaurant-a', 'shared');
      });
    } finally {
      release.release();
      await first;
    }
  });

  it('coordinates two branches through their common restaurant key', async () => {
    const restaurantId = process.env.CUR3_FIXTURE_RESTAURANT_ID;
    const firstBranch = process.env.CUR3_FIXTURE_BRANCH_ID;
    const otherBranch = process.env.CUR3_FIXTURE_OTHER_BRANCH_ID;
    if (
      !restaurantId ||
      !firstBranch ||
      !otherBranch ||
      firstBranch === otherBranch
    )
      throw new Error('Two distinct CUR.3 branch fixtures are required');
    const branches = await prisma.branch.findMany({
      where: { restaurantId, id: { in: [firstBranch, otherBranch] } },
      select: { id: true },
    });
    if (branches.length !== 2)
      throw new Error(
        'The CUR.3 branches must belong to the fixture restaurant',
      );
    const acquired = gate();
    const release = gate();
    const first = prisma.$transaction(async (tx) => {
      await lockBranchRestaurantFinancialState(tx, firstBranch);
      acquired.release();
      await release.promise;
    });
    try {
      await acquired.promise;
      await prisma.$transaction(async (tx) => {
        await lockBranchRestaurantFinancialState(tx, otherBranch);
      });
      await prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<
          { acquired: boolean }[]
        >`SELECT pg_try_advisory_xact_lock(${restaurantCoordinationKey(restaurantId)}) AS acquired`;
        expect(rows[0].acquired).toBe(false);
      });
    } finally {
      release.release();
      await first;
    }
  });

  it('permits an independent restaurant to acquire an exclusive lock', async () => {
    const a = 'cur3-restaurant-a';
    const b = 'cur3-restaurant-b';
    expect(restaurantCoordinationKey(a)).not.toEqual(
      restaurantCoordinationKey(b),
    );
    const acquired = gate();
    const release = gate();
    const first = prisma.$transaction(async (tx) => {
      await lockRestaurantFinancialState(tx, a, 'shared');
      acquired.release();
      await release.promise;
    });
    try {
      await acquired.promise;
      await prisma.$transaction(async (tx) => {
        await lockRestaurantFinancialState(tx, b, 'exclusive');
      });
    } finally {
      release.release();
      await first;
    }
  });

  it('restores transaction-local lock_timeout after acquisition', async () => {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('lock_timeout', '4500ms', true)`;
      await lockRestaurantFinancialState(tx, 'cur3-restaurant-a', 'shared');
      const rows = await tx.$queryRaw<
        { value: string }[]
      >`SELECT current_setting('lock_timeout') AS value`;
      expect(rows[0].value).toBe('4500ms');
    });
  });

  it('releases the shared lock when its transaction rolls back', async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        await lockRestaurantFinancialState(tx, 'cur3-rollback', 'shared');
        throw new Error('intentional rollback');
      }),
    ).rejects.toThrow('intentional rollback');
    await prisma.$transaction(async (tx) => {
      await lockRestaurantFinancialState(tx, 'cur3-rollback', 'exclusive');
    });
  });

  it('rolls back a guarded ingredient write', async () => {
    const restaurantId = process.env.CUR3_FIXTURE_RESTAURANT_ID;
    const branchId = process.env.CUR3_FIXTURE_BRANCH_ID;
    if (!restaurantId || !branchId)
      throw new Error('An isolated CUR.3 fixture is required');
    const branch = await prisma.branch.findFirst({
      where: { id: branchId, restaurantId },
      select: { id: true },
    });
    if (!branch)
      throw new Error('The CUR.3 branch fixture is outside its restaurant');
    const id = `cur3-${randomUUID()}`;
    await expect(
      prisma.$transaction(async (tx) => {
        await lockRestaurantFinancialState(tx, restaurantId, 'shared');
        await tx.ingredient.create({
          data: { id, branchId, name: id, unit: 'KG' },
        });
        throw new Error('intentional writer rollback');
      }),
    ).rejects.toThrow('intentional writer rollback');
    expect(await prisma.ingredient.findUnique({ where: { id } })).toBeNull();
  });

  it('rolls back an ingredient created through the inventory service', async () => {
    const restaurantId = process.env.CUR3_FIXTURE_RESTAURANT_ID;
    const branchId = process.env.CUR3_FIXTURE_BRANCH_ID;
    if (!restaurantId || !branchId)
      throw new Error('An isolated CUR.3 fixture is required');
    const branch = await prisma.branch.findFirst({
      where: { id: branchId, restaurantId },
      select: { id: true },
    });
    if (!branch)
      throw new Error('The CUR.3 branch fixture is outside its restaurant');
    const id = `cur3-${randomUUID()}`;
    const name = `CUR3-${id}`;
    if (await prisma.ingredient.findUnique({ where: { id } }))
      throw new Error('CUR.3 fixture identifier collision');
    let observedId: string | undefined;
    const adapter = {
      $transaction: async (
        fn: (tx: Prisma.TransactionClient) => Promise<{ id: string }>,
      ) =>
        prisma.$transaction(async (tx) => {
          const created = await fn(tx);
          observedId = created.id;
          throw new Error('intentional service writer rollback');
        }),
    };
    const inventory = new InventoryService(adapter as never, {} as never);
    try {
      await expect(
        inventory.createIngredient(branchId, {
          id,
          name,
          unit: 'KG',
          reorderLevel: 0,
          isActive: true,
        } as never),
      ).rejects.toThrow('intentional service writer rollback');
      expect(observedId).toBe(id);
      expect(await prisma.ingredient.findUnique({ where: { id } })).toBeNull();
    } finally {
      await prisma.ingredient.deleteMany({ where: { id, branchId, name } });
    }
  });

  it('distinguishes zero and nonzero customer balances in the real currency guard', async () => {
    const restaurantId = process.env.CUR3_FIXTURE_RESTAURANT_ID;
    const branchId = process.env.CUR3_FIXTURE_BRANCH_ID;
    if (!restaurantId || !branchId)
      throw new Error('An isolated CUR.3 fixture is required');
    const settings = new SettingsService(
      prisma as never,
      { record: jest.fn() } as never,
    );
    const guard = settings as unknown as {
      hasStoredMonetaryData(
        id: string,
        tx: Prisma.TransactionClient,
      ): Promise<boolean>;
    };
    await expect(
      prisma.$transaction(async (tx) => {
        const branch = await tx.branch.findFirst({
          where: { id: branchId, restaurantId },
          select: { id: true },
        });
        if (!branch)
          throw new Error('The CUR.3 branch fixture is outside its restaurant');
        await lockRestaurantFinancialState(tx, restaurantId, 'shared');
        if (await guard.hasStoredMonetaryData(restaurantId, tx))
          throw new Error(
            'The CUR.3 restaurant fixture must have no guarded records',
          );
        const customer = await tx.customer.create({
          data: { branchId, name: `CUR3-${randomUUID()}` },
        });
        expect(await guard.hasStoredMonetaryData(restaurantId, tx)).toBe(false);
        await tx.customer.update({
          where: { id: customer.id },
          data: { loyaltyPoints: 1 },
        });
        expect(await guard.hasStoredMonetaryData(restaurantId, tx)).toBe(true);
        await tx.customer.update({
          where: { id: customer.id },
          data: { loyaltyPoints: 0, walletBalance: 1 },
        });
        expect(await guard.hasStoredMonetaryData(restaurantId, tx)).toBe(true);
        throw new Error('intentional fixture rollback');
      }),
    ).rejects.toThrow('intentional fixture rollback');
  });

  it('distinguishes null from zero reservation deposits in the real currency guard', async () => {
    const restaurantId = process.env.CUR3_FIXTURE_RESTAURANT_ID;
    const branchId = process.env.CUR3_FIXTURE_BRANCH_ID;
    if (!restaurantId || !branchId)
      throw new Error('An isolated CUR.3 fixture is required');
    const settings = new SettingsService(
      prisma as never,
      { record: jest.fn() } as never,
    );
    const guard = settings as unknown as {
      hasStoredMonetaryData(
        id: string,
        tx: Prisma.TransactionClient,
      ): Promise<boolean>;
    };
    await expect(
      prisma.$transaction(async (tx) => {
        const branch = await tx.branch.findFirst({
          where: { id: branchId, restaurantId },
          select: { id: true },
        });
        if (!branch)
          throw new Error('The CUR.3 branch fixture is outside its restaurant');
        await lockRestaurantFinancialState(tx, restaurantId, 'shared');
        if (await guard.hasStoredMonetaryData(restaurantId, tx))
          throw new Error(
            'The CUR.3 restaurant fixture must have no guarded records',
          );
        const reservation = await tx.reservation.create({
          data: {
            branchId,
            customerName: `CUR3-${randomUUID()}`,
            guestCount: 1,
            reservedAt: new Date(),
            deposit: null,
          },
        });
        expect(await guard.hasStoredMonetaryData(restaurantId, tx)).toBe(false);
        await tx.reservation.update({
          where: { id: reservation.id },
          data: { deposit: 0 },
        });
        expect(await guard.hasStoredMonetaryData(restaurantId, tx)).toBe(true);
        throw new Error('intentional fixture rollback');
      }),
    ).rejects.toThrow('intentional fixture rollback');
  });

  it('allows same-currency and unrelated settings edits', async () => {
    const restaurantId = process.env.CUR3_FIXTURE_RESTAURANT_ID;
    const branchId = process.env.CUR3_FIXTURE_BRANCH_ID;
    if (!restaurantId || !branchId)
      throw new Error('An isolated CUR.3 fixture is required');
    await expect(
      prisma.$transaction(async (tx) => {
        const branch = await tx.branch.findFirst({
          where: { id: branchId, restaurantId },
          select: { restaurant: { select: { currency: true } } },
        });
        if (!branch)
          throw new Error('The CUR.3 branch fixture is outside its restaurant');
        const adapter = {
          $transaction: async (
            fn: (client: Prisma.TransactionClient) => Promise<unknown>,
          ) => fn(tx),
        };
        const settings = new SettingsService(
          adapter as never,
          { record: jest.fn() } as never,
        );
        await settings.updateRestaurant(restaurantId, 'cur3-audit-stub', {
          currency: branch.restaurant.currency,
        });
        const name = `CUR3-${randomUUID().slice(0, 8)}`;
        const updated = await settings.updateRestaurant(
          restaurantId,
          'cur3-audit-stub',
          { name },
        );
        expect(updated.name).toBe(name);
        throw new Error('intentional fixture rollback');
      }),
    ).rejects.toThrow('intentional fixture rollback');
  });

  it('times out an exclusive lock while a shared transaction holds it', async () => {
    const acquired = gate();
    const release = gate();
    const first = prisma.$transaction(async (tx) => {
      await lockRestaurantFinancialState(tx, 'cur3-timeout', 'shared');
      acquired.release();
      await release.promise;
    });
    try {
      await acquired.promise;
      await expect(
        prisma.$transaction(async (tx) => {
          await lockRestaurantFinancialState(tx, 'cur3-timeout', 'exclusive');
        }),
      ).rejects.toThrow();
    } finally {
      release.release();
      await first;
    }
  });

  it('rejects a currency change after the inventory service creates a guarded ingredient', async () => {
    const restaurantId = process.env.CUR3_FIXTURE_RESTAURANT_ID;
    const branchId = process.env.CUR3_FIXTURE_BRANCH_ID;
    if (!restaurantId || !branchId) {
      throw new Error(
        'An isolated CUR.3 restaurant and branch fixture is required',
      );
    }
    const branch = await prisma.branch.findFirst({
      where: { id: branchId, restaurantId },
      select: { restaurant: { select: { currency: true } } },
    });
    if (!branch)
      throw new Error('The CUR.3 branch fixture is outside its restaurant');
    const inventory = new InventoryService(prisma as never, {} as never);
    const settings = new SettingsService(
      prisma as never,
      { record: jest.fn() } as never,
    );
    const internal = settings as unknown as {
      hasStoredMonetaryData(
        id: string,
        tx: Prisma.TransactionClient,
      ): Promise<boolean>;
    };
    const occupied = await prisma.$transaction((tx) =>
      internal.hasStoredMonetaryData(restaurantId, tx),
    );
    if (occupied)
      throw new Error(
        'The CUR.3 restaurant fixture must have no guarded records',
      );
    const id = `cur3-${randomUUID()}`;
    const name = `CUR3-${id}`;
    if (await prisma.ingredient.findUnique({ where: { id } }))
      throw new Error('CUR.3 fixture identifier collision');
    try {
      const created = await inventory.createIngredient(branchId, {
        id,
        name,
        unit: 'KG',
        reorderLevel: 0,
        isActive: true,
      } as never);
      expect(created.id).toBe(id);
      const target = branch.restaurant.currency === 'AUD' ? 'INR' : 'AUD';
      await expect(
        settings.updateRestaurant(restaurantId, 'cur3-audit-stub', {
          currency: target,
        }),
      ).rejects.toThrow('Currency cannot change after financial data exists');
    } finally {
      await prisma.ingredient.deleteMany({ where: { id, branchId, name } });
    }
  });

  it('rechecks eligibility after a waiting currency update when the writer commits first', async () => {
    const restaurantId = process.env.CUR3_FIXTURE_RESTAURANT_ID;
    const branchId = process.env.CUR3_FIXTURE_BRANCH_ID;
    if (!restaurantId || !branchId)
      throw new Error('An isolated CUR.3 fixture is required');
    const branch = await prisma.branch.findFirst({
      where: { id: branchId, restaurantId },
      select: { restaurant: { select: { currency: true } } },
    });
    if (!branch)
      throw new Error('The CUR.3 branch fixture is outside its restaurant');
    const audit = { record: jest.fn() };
    const normalSettings = new SettingsService(prisma as never, audit as never);
    const guard = normalSettings as unknown as {
      hasStoredMonetaryData(
        id: string,
        tx: Prisma.TransactionClient,
      ): Promise<boolean>;
    };
    if (
      await prisma.$transaction((tx) =>
        guard.hasStoredMonetaryData(restaurantId, tx),
      )
    )
      throw new Error(
        'The CUR.3 restaurant fixture must have no guarded records',
      );
    const id = `cur3-${randomUUID()}`;
    const name = `CUR3-${id}`;
    if (await prisma.ingredient.findUnique({ where: { id } }))
      throw new Error('CUR.3 fixture identifier collision');
    const writerReady = gate();
    const releaseWriter = gate();
    const updateReady = gate();
    let updatePid = 0;
    const writerAdapter = {
      $transaction: async (
        fn: (tx: Prisma.TransactionClient) => Promise<unknown>,
      ) =>
        prisma.$transaction(
          async (tx) => {
            const result = await fn(tx);
            writerReady.release();
            await releaseWriter.promise;
            return result;
          },
          { timeout: 10000 },
        ),
    };
    const updateAdapter = {
      $transaction: async (
        fn: (tx: Prisma.TransactionClient) => Promise<unknown>,
      ) =>
        prisma.$transaction(
          async (tx) => {
            const rows = await tx.$queryRaw<
              { pid: number }[]
            >`SELECT pg_backend_pid() AS pid`;
            updatePid = rows[0].pid;
            updateReady.release();
            return fn(tx);
          },
          { timeout: 10000 },
        ),
    };
    const inventory = new InventoryService(writerAdapter as never, {} as never);
    const settings = new SettingsService(
      updateAdapter as never,
      audit as never,
    );
    const writer = inventory.createIngredient(branchId, {
      id,
      name,
      unit: 'KG',
      reorderLevel: 0,
      isActive: true,
    } as never);
    let change: Promise<{ error: unknown }> | undefined;
    try {
      await Promise.race([
        writerReady.promise,
        writer.then(() => {
          throw new Error('Writer finished before the barrier');
        }),
      ]);
      const target = branch.restaurant.currency === 'AUD' ? 'INR' : 'AUD';
      change = settings
        .updateRestaurant(restaurantId, 'cur3-audit-stub', { currency: target })
        .then(
          () => ({ error: null }),
          (error: unknown) => ({ error }),
        );
      await Promise.race([
        updateReady.promise,
        change.then(() => {
          throw new Error('Currency update finished before the barrier');
        }),
      ]);
      await waitForBlockedBackend(prisma, updatePid);
      releaseWriter.release();
      await writer;
      const result = await change;
      expect(result.error).toBeInstanceOf(Error);
      expect((result.error as Error).message).toContain(
        'Currency cannot change after financial data exists',
      );
    } finally {
      releaseWriter.release();
      await Promise.allSettled([writer, ...(change ? [change] : [])]);
      await prisma.ingredient.deleteMany({ where: { id, branchId, name } });
    }
  }, 15000);

  it('rolls back a financial profile, revision, and audit together', async () => {
    const restaurantId = process.env.CUR3_FIXTURE_RESTAURANT_ID;
    const branchId = process.env.CUR3_FIXTURE_BRANCH_ID;
    if (!restaurantId || !branchId)
      throw new Error('An isolated CUR.3 fixture is required');
    const branch = await prisma.branch.findFirst({
      where: { id: branchId, restaurantId },
      select: {
        financialProfileRevision: true,
        restaurant: { select: { currency: true } },
      },
    });
    if (!branch)
      throw new Error('The CUR.3 branch fixture is outside its restaurant');
    const user = await prisma.user.findFirst({
      where: { restaurantId },
      select: { id: true },
    });
    if (!user)
      throw new Error('A fixture user is required for audit ownership');
    const operationId = randomUUID();
    const audit = new AuditService(prisma as never);
    let createdProfileId: string | undefined;
    const failingAdapter = {
      $transaction: async (
        fn: (tx: Prisma.TransactionClient) => Promise<unknown>,
      ) =>
        prisma.$transaction(async (tx) => {
          const result = (await fn(tx)) as { id: string };
          createdProfileId = result.id;
          throw new Error('CUR.3 deliberate outer rollback');
        }),
    };
    const profiles = new TaxProfilesService(failingAdapter as never, audit);
    await expect(
      profiles.createAndActivate(branchId, user.id, {
        operationId,
        expectedRevision: branch.financialProfileRevision,
        country: 'US',
        currency: branch.restaurant.currency,
        locale: 'en-US',
        timezone: 'UTC',
        taxRegime: 'CUSTOM',
        taxMode: 'INCLUSIVE',
        taxRegistered: false,
        issuancePolicy: 'ON_FINAL_SETTLEMENT',
        cashRoundingEnabled: false,
      }),
    ).rejects.toThrow('CUR.3 deliberate outer rollback');
    expect(createdProfileId).toBeDefined();
    expect(
      await prisma.branchTaxProfileVersion.findFirst({
        where: { branchId, createOperationId: operationId },
      }),
    ).toBeNull();
    expect(
      await prisma.branch.findUniqueOrThrow({
        where: { id: branchId },
        select: { financialProfileRevision: true },
      }),
    ).toEqual({ financialProfileRevision: branch.financialProfileRevision });
    expect(
      await prisma.auditLog.findFirst({
        where: {
          action: 'tax_profile.activated',
          entityId: createdProfileId,
        },
      }),
    ).toBeNull();
  }, 15000);

  it('rolls back a currency update and releases its exclusive coordination lock', async () => {
    const restaurantId = process.env.CUR3_FIXTURE_RESTAURANT_ID;
    if (!restaurantId) throw new Error('An isolated CUR.3 fixture is required');
    const current = await prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { currency: true, upiVpa: true },
    });
    if (!current) throw new Error('The CUR.3 restaurant fixture is missing');
    if (current.upiVpa)
      throw new Error('The CUR.3 currency fixture must have UPI disabled');
    const targetCurrency = current.currency === 'AUD' ? 'INR' : 'AUD';
    const adapter = {
      $transaction: async (
        fn: (tx: Prisma.TransactionClient) => Promise<unknown>,
      ) =>
        prisma.$transaction(async (tx) => {
          await fn(tx);
          throw new Error('CUR.3 deliberate currency rollback');
        }),
    };
    const settings = new SettingsService(
      adapter as never,
      { record: jest.fn() } as never,
    );
    await expect(
      settings.updateRestaurant(restaurantId, 'cur3-audit-stub', {
        currency: targetCurrency,
      }),
    ).rejects.toThrow('CUR.3 deliberate currency rollback');
    expect(
      await prisma.restaurant.findUniqueOrThrow({
        where: { id: restaurantId },
        select: { currency: true },
      }),
    ).toEqual({ currency: current.currency });
    await prisma.$transaction((tx) =>
      lockRestaurantFinancialState(tx, restaurantId, 'shared'),
    );
  }, 15000);

  it('allows currency eligibility after the last guarded ingredient is deleted', async () => {
    const restaurantId = process.env.CUR3_FIXTURE_RESTAURANT_ID;
    const branchId = process.env.CUR3_FIXTURE_BRANCH_ID;
    if (!restaurantId || !branchId)
      throw new Error('An isolated CUR.3 fixture is required');
    const branch = await prisma.branch.findFirst({
      where: { id: branchId, restaurantId },
      select: { restaurant: { select: { currency: true, upiVpa: true } } },
    });
    if (!branch)
      throw new Error('The CUR.3 branch fixture is outside its restaurant');
    if (branch.restaurant.upiVpa)
      throw new Error('The CUR.3 currency fixture must have UPI disabled');
    const originalCurrency = branch.restaurant.currency;
    const targetCurrency = originalCurrency === 'AUD' ? 'INR' : 'AUD';
    const audit = { record: jest.fn() };
    const settings = new SettingsService(prisma as never, audit as never);
    const guard = settings as unknown as {
      hasStoredMonetaryData(
        id: string,
        tx: Prisma.TransactionClient,
      ): Promise<boolean>;
    };
    if (
      await prisma.$transaction((tx) =>
        guard.hasStoredMonetaryData(restaurantId, tx),
      )
    )
      throw new Error(
        'The CUR.3 restaurant fixture must have no guarded records',
      );
    const id = `cur3-${randomUUID()}`;
    const name = `CUR3-${id}`;
    const inventory = new InventoryService(prisma as never, {} as never);
    try {
      await inventory.createIngredient(branchId, {
        id,
        name,
        unit: 'KG',
        reorderLevel: 0,
        isActive: true,
      } as never);
      await expect(
        settings.updateRestaurant(restaurantId, 'cur3-audit-stub', {
          currency: targetCurrency,
        }),
      ).rejects.toThrow('Currency cannot change after financial data exists');
      await inventory.deleteIngredient(branchId, id);
      await expect(
        settings.updateRestaurant(restaurantId, 'cur3-audit-stub', {
          currency: targetCurrency,
        }),
      ).resolves.toBeDefined();
    } finally {
      await prisma.ingredient.deleteMany({ where: { id, branchId, name } });
      const latest = await prisma.restaurant.findUnique({
        where: { id: restaurantId },
        select: { currency: true },
      });
      if (latest && latest.currency !== originalCurrency) {
        await settings.updateRestaurant(restaurantId, 'cur3-audit-stub', {
          currency: originalCurrency,
        });
      }
    }
  }, 15000);

  it('allows the first financial writer after a coordinated currency change commits', async () => {
    const restaurantId = process.env.CUR3_FIXTURE_RESTAURANT_ID;
    const branchId = process.env.CUR3_FIXTURE_BRANCH_ID;
    if (!restaurantId || !branchId)
      throw new Error('An isolated CUR.3 fixture is required');
    const branch = await prisma.branch.findFirst({
      where: { id: branchId, restaurantId },
      select: {
        restaurant: {
          select: { currency: true, upiVpa: true },
        },
      },
    });
    if (!branch)
      throw new Error('The CUR.3 branch fixture is outside its restaurant');
    if (branch.restaurant.upiVpa)
      throw new Error('The CUR.3 currency fixture must have UPI disabled');
    const originalCurrency = branch.restaurant.currency;
    const targetCurrency = originalCurrency === 'AUD' ? 'INR' : 'AUD';
    const audit = { record: jest.fn() };
    const baseSettings = new SettingsService(prisma as never, audit as never);
    const guard = baseSettings as unknown as {
      hasStoredMonetaryData(
        id: string,
        tx: Prisma.TransactionClient,
      ): Promise<boolean>;
    };
    if (
      await prisma.$transaction((tx) =>
        guard.hasStoredMonetaryData(restaurantId, tx),
      )
    )
      throw new Error(
        'The CUR.3 restaurant fixture must have no guarded records',
      );

    const id = `cur3-${randomUUID()}`;
    const name = `CUR3-${id}`;
    if (await prisma.ingredient.findUnique({ where: { id } }))
      throw new Error('CUR.3 fixture identifier collision');
    const currencyReady = gate();
    const releaseCurrency = gate();
    const writerAttempted = gate();
    let writerPid = 0;
    const currencyAdapter = {
      $transaction: async (
        fn: (tx: Prisma.TransactionClient) => Promise<unknown>,
      ) =>
        prisma.$transaction(
          async (tx) => {
            const result = await fn(tx);
            currencyReady.release();
            await releaseCurrency.promise;
            return result;
          },
          { timeout: 10000 },
        ),
    };
    const writerAdapter = {
      $transaction: async (
        fn: (tx: Prisma.TransactionClient) => Promise<unknown>,
      ) =>
        prisma.$transaction(
          async (tx) => {
            const rows = await tx.$queryRaw<
              { pid: number }[]
            >`SELECT pg_backend_pid() AS pid`;
            writerPid = rows[0].pid;
            writerAttempted.release();
            const result = await fn(tx);
            return result;
          },
          { timeout: 10000 },
        ),
    };
    const settings = new SettingsService(
      currencyAdapter as never,
      audit as never,
    );
    const inventory = new InventoryService(writerAdapter as never, {} as never);
    let writer: Promise<unknown> | undefined;
    let change: Promise<unknown> | undefined;
    try {
      change = settings.updateRestaurant(restaurantId, 'cur3-audit-stub', {
        currency: targetCurrency,
      });
      await currencyReady.promise;
      writer = inventory.createIngredient(branchId, {
        id,
        name,
        unit: 'KG',
        reorderLevel: 0,
        isActive: true,
      } as never);
      await Promise.race([
        writerAttempted.promise,
        writer.then(() => {
          throw new Error('Financial writer finished before currency commit');
        }),
      ]);
      await waitForBlockedBackend(prisma, writerPid);
      releaseCurrency.release();
      await change;
      await writer;
      expect(
        await prisma.ingredient.findUnique({ where: { id } }),
      ).toMatchObject({ id, branchId, name });
    } finally {
      releaseCurrency.release();
      await Promise.allSettled([
        ...(change ? [change] : []),
        ...(writer ? [writer] : []),
      ]);
      await prisma.ingredient.deleteMany({ where: { id, branchId, name } });
      const current = await prisma.restaurant.findUnique({
        where: { id: restaurantId },
        select: { currency: true },
      });
      if (current && current.currency !== originalCurrency) {
        await prisma.ingredient.deleteMany({ where: { id, branchId, name } });
        await settings.updateRestaurant(restaurantId, 'cur3-audit-stub', {
          currency: originalCurrency,
        });
      }
    }
  }, 15000);
});
