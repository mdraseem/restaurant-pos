import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { taxProfileCreateSchema } from '@nodedr-restaurant/types';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { TaxProfilesController } from './tax-profiles.controller';
import { TaxProfilesService } from './tax-profiles.service';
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

type Profile = typeof dto & {
  id: string;
  branchId: string;
  version: number;
  retiredAt: Date | null;
  createOperationId: string;
  createPayloadHash: string;
  taxIdentifier: string | null;
};

function stateful() {
  const rows: Profile[] = [];
  const revisions = new Map<string, number>();
  const intents = createIntentStore();
  const tx = {
    financialProfileCreationIntent: intents.delegate,
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'branch', value: '0' }]),
    branch: {
      findUniqueOrThrow: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve({
          financialProfileRevision: revisions.get(where.id) ?? 0,
          restaurantId: 'restaurant',
          restaurant: { currency: 'AUD' },
        }),
      ),
      update: jest.fn(({ where }: { where: { id: string } }) => {
        revisions.set(where.id, (revisions.get(where.id) ?? 0) + 1);
        return Promise.resolve({});
      }),
    },
    branchTaxProfileVersion: {
      findUnique: jest.fn(
        ({
          where,
        }: {
          where: {
            branchId_createOperationId?: {
              branchId: string;
              createOperationId: string;
            };
            branchId_version?: { branchId: string; version: number };
          };
        }) => {
          const op = where.branchId_createOperationId;
          const version = where.branchId_version;
          return Promise.resolve(
            rows.find((row) =>
              op
                ? row.branchId === op.branchId &&
                  row.createOperationId === op.createOperationId
                : row.branchId === version?.branchId &&
                  row.version === version.version,
            ) ?? null,
          );
        },
      ),
      findFirst: jest.fn(({ where }: { where: { branchId: string } }) =>
        Promise.resolve(
          rows.find(
            (row) => row.branchId === where.branchId && !row.retiredAt,
          ) ?? null,
        ),
      ),
      aggregate: jest.fn(({ where }: { where: { branchId: string } }) =>
        Promise.resolve({
          _max: {
            version: Math.max(
              0,
              ...rows
                .filter((row) => row.branchId === where.branchId)
                .map((row) => row.version),
            ),
          },
        }),
      ),
      create: jest.fn(({ data }: { data: Profile }) => {
        const row = {
          ...data,
          id: `${data.branchId}-${data.version}`,
          retiredAt: null,
        };
        rows.push(row);
        return Promise.resolve({ ...row });
      }),
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id: string };
          data: { retiredAt: Date | null };
        }) => {
          const row = rows.find((item) => item.id === where.id);
          if (!row) throw new Error('missing profile');
          row.retiredAt = data.retiredAt;
          return Promise.resolve({ ...row });
        },
      ),
    },
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const prisma = {
    $transaction: (callback: (value: typeof tx) => Promise<unknown>) =>
      callback(tx),
  };
  return {
    service: autoPrepareIntents(
      new TaxProfilesService(prisma as never, audit as never),
      intents,
    ),
    rows,
    revisions,
    tx,
    audit,
  };
}

describe('profile isolation and ABA', () => {
  it('rejects a stale creation after actual v1 → v2 → v1 service transitions', async () => {
    const f = stateful();
    await f.service.createAndActivate('a', 'user', dto);
    expect(f.revisions.get('a')).toBe(1);
    await f.service.createAndActivate('a', 'user', {
      ...dto,
      expectedRevision: 1,
      operationId: 'f121a00f-512f-4967-a78d-9f3e060ec62f',
    });
    expect(f.revisions.get('a')).toBe(2);
    await f.service.activate('a', 1, 'user', 2);
    expect(f.revisions.get('a')).toBe(3);
    const writes = f.tx.branchTaxProfileVersion.update.mock.calls.length;
    const audits = f.audit.record.mock.calls.length;
    await expect(
      f.service.createAndActivate('a', 'user', {
        ...dto,
        expectedRevision: 1,
        operationId: 'b121a00f-512f-4967-a78d-9f3e060ec62f',
      }),
    ).rejects.toMatchObject({
      response: { code: 'FINANCIAL_PROFILE_REVISION_CONFLICT' },
    });
    expect(
      f.rows.filter((row) => !row.retiredAt).map((row) => row.version),
    ).toEqual([1]);
    expect(f.rows).toHaveLength(2);
    expect(f.revisions.get('a')).toBe(3);
    expect(f.tx.branchTaxProfileVersion.update).toHaveBeenCalledTimes(writes);
    expect(f.audit.record).toHaveBeenCalledTimes(audits);
  });

  it('scopes identical operation IDs independently to each branch', async () => {
    const f = stateful();
    const findFirst = jest.fn().mockResolvedValue({ branchId: 'assigned' });
    const access = new BranchAccessService({
      userBranch: { findFirst },
    } as never);
    const controller = new TaxProfilesController(f.service, access);
    const user = { id: 'user', restaurantId: 'restaurant' } as never;
    const a = await controller.create(user, 'a', dto);
    const b = await controller.create(user, 'b', dto);
    expect(a.id).not.toBe(b.id);
    expect(f.rows).toHaveLength(2);
    expect((await controller.create(user, 'a', dto)).id).toBe(a.id);
    expect((await controller.create(user, 'b', dto)).id).toBe(b.id);
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        userId: 'user',
        branch: { id: 'a', restaurantId: 'restaurant' },
      },
      select: { branchId: true },
    });
  });

  it('enforces real branch assignment and tenant scoping before replay', async () => {
    const f = stateful();
    await f.service.createAndActivate('branch-b', 'user-b', dto);
    const lookupCount =
      f.tx.branchTaxProfileVersion.findUnique.mock.calls.length;
    const findFirst = jest.fn().mockResolvedValue(null);
    const access = new BranchAccessService({
      userBranch: { findFirst },
    } as never);
    const controller = new TaxProfilesController(f.service, access);
    await expect(
      controller.create(
        { id: 'user-a', restaurantId: 'restaurant-a' } as never,
        'branch-b',
        dto,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        userId: 'user-a',
        branch: { id: 'branch-b', restaurantId: 'restaurant-a' },
      },
      select: { branchId: true },
    });
    expect(f.tx.branchTaxProfileVersion.findUnique).toHaveBeenCalledTimes(
      lookupCount,
    );
    expect(f.rows).toHaveLength(1);
    expect(f.audit.record).toHaveBeenCalledTimes(1);
  });

  it('enforces actual settings.manage guard metadata', () => {
    const guard = new PermissionsGuard(new Reflector());
    const ctx = {
      getHandler: () =>
        Object.getOwnPropertyDescriptor(
          TaxProfilesController.prototype,
          'create',
        )!.value as () => unknown,
      getClass: () => TaxProfilesController,
      switchToHttp: () => ({
        getRequest: () => ({ user: { permissions: [] } }),
      }),
    } as unknown as ExecutionContext;
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });
});
