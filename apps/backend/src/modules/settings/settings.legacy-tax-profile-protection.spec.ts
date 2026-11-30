import { ConflictException } from '@nestjs/common';
import type { BranchSettingsDto } from '@nodedr-restaurant/types';
import { SettingsService } from './settings.service';

const legacyBranch = {
  gstNumber: '27ABCDE1234F1Z5',
  country: 'IN',
  taxRegime: 'INDIA_GST',
  taxMode: 'INCLUSIVE',
  taxLabel: 'GST',
  taxId: '27ABCDE1234F1Z5',
};

type LegacyBranch = typeof legacyBranch;
type UpdateArgs = { data: BranchSettingsDto };
type ActiveProfileQuery = {
  where: { branchId: string; retiredAt: null };
};

function build(
  options: {
    activeBranchId?: string | null;
    branch?: Partial<LegacyBranch>;
  } = {},
) {
  const events: string[] = [];
  const branch = { ...legacyBranch, ...options.branch };
  const update = jest.fn(({ data }: UpdateArgs) =>
    Promise.resolve({
      id: 'branch-1',
      ...branch,
      ...data,
    }),
  );
  const tx = {
    $queryRaw: jest.fn(() => {
      events.push('lock');
      return Promise.resolve([{ id: 'branch-1' }]);
    }),
    branch: {
      findUniqueOrThrow: jest.fn(() => {
        events.push('branch');
        return Promise.resolve(branch);
      }),
      update: jest.fn((args: UpdateArgs) => {
        events.push('update');
        return update(args);
      }),
    },
    branchTaxProfileVersion: {
      findFirst: jest.fn(({ where }: ActiveProfileQuery) => {
        events.push('profile');
        return Promise.resolve(
          options.activeBranchId === where.branchId
            ? { id: 'profile-1' }
            : null,
        );
      }),
    },
    financialProfileCreationIntent: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
  };
  const prisma = {
    $transaction: jest.fn(
      (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
    ),
  };
  const audit = {
    record: jest.fn(() => {
      events.push('audit');
      return Promise.resolve(undefined);
    }),
  };
  const service = new SettingsService(prisma as never, audit as never);
  return { service, tx, update, audit, events, prisma };
}

describe('SettingsService legacy tax settings with active financial profiles', () => {
  it('preserves legacy tax updates when no active profile exists', async () => {
    const { service, update } = build();

    await service.updateBranch('branch-1', 'owner-1', { taxMode: 'EXCLUSIVE' });

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { taxMode: 'EXCLUSIVE' } }),
    );
  });

  it('rejects a legacy tax mode change for an active Australian profile', async () => {
    const { service, update } = build({ activeBranchId: 'branch-1' });

    await expect(
      service.updateBranch('branch-1', 'owner-1', { taxMode: 'EXCLUSIVE' }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(update).not.toHaveBeenCalled();
  });

  it('rejects a legacy tax regime change for an active Indian profile', async () => {
    const { service, update } = build({ activeBranchId: 'branch-1' });

    await expect(
      service.updateBranch('branch-1', 'owner-1', { taxRegime: 'EU_VAT' }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(update).not.toHaveBeenCalled();
  });

  const protectedChanges: Array<[string, BranchSettingsDto]> = [
    ['country', { country: 'AU' }],
    ['gst number', { gstNumber: 'ABN-123' }],
    ['tax identifier', { taxId: 'ABN-123' }],
    ['custom tax label', { taxLabel: 'Service Tax' }],
    ['clearing a tax label', { taxLabel: null }],
  ];

  it.each(protectedChanges)(
    'rejects an active-profile legacy %s change',
    async (_name, dto) => {
      const { service, update } = build({ activeBranchId: 'branch-1' });

      await expect(
        service.updateBranch('branch-1', 'owner-1', dto),
      ).rejects.toMatchObject({
        message:
          'Legacy financial settings cannot be changed while an active financial profile exists.',
      });

      expect(update).not.toHaveBeenCalled();
    },
  );

  it('allows omitted protected fields and an unrelated branch setting', async () => {
    const { service, update, audit } = build({ activeBranchId: 'branch-1' });

    await service.updateBranch('branch-1', 'owner-1', {
      name: 'Renamed branch',
    });

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { name: 'Renamed branch' } }),
    );
    expect(audit.record).toHaveBeenCalled();
  });

  it('allows explicitly unchanged protected fields', async () => {
    const { service, update } = build({ activeBranchId: 'branch-1' });

    await service.updateBranch('branch-1', 'owner-1', {
      country: 'IN',
      taxRegime: 'INDIA_GST',
      taxMode: 'INCLUSIVE',
      taxLabel: 'GST',
      taxId: '27ABCDE1234F1Z5',
      gstNumber: '27ABCDE1234F1Z5',
    });

    expect(update).toHaveBeenCalled();
  });

  it('rejects mixed updates before applying any permitted branch changes', async () => {
    const { service, update, audit } = build({ activeBranchId: 'branch-1' });

    await expect(
      service.updateBranch('branch-1', 'owner-1', {
        name: 'Should not persist',
        taxMode: 'EXCLUSIVE',
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(update).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('does not let another branch profile block the target branch update', async () => {
    const { service, update, tx } = build({ activeBranchId: 'other-branch' });

    await service.updateBranch('branch-1', 'owner-1', { taxMode: 'EXCLUSIVE' });

    expect(tx.branchTaxProfileVersion.findFirst).toHaveBeenCalledWith({
      where: { branchId: 'branch-1', retiredAt: null },
      select: { id: true },
    });
    expect(update).toHaveBeenCalled();
  });

  it('locks the branch before checking the active profile or updating settings', async () => {
    const { service, events } = build({ activeBranchId: 'branch-1' });

    await expect(
      service.updateBranch('branch-1', 'owner-1', { taxMode: 'EXCLUSIVE' }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(events).toEqual(['lock', 'branch', 'profile']);
  });

  it('protects the existing automatic tax-mode default as part of the effective update', async () => {
    const { service, update } = build({
      activeBranchId: 'branch-1',
      branch: { taxMode: 'EXCLUSIVE' },
    });

    await expect(
      service.updateBranch('branch-1', 'owner-1', { taxRegime: 'INDIA_GST' }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(update).not.toHaveBeenCalled();
  });
});
