import { SettingsService } from './settings.service';
import { BranchesController } from '../restaurants/branches.controller';

const restaurant = { id: 'restaurant-1', name: 'Restaurant', currency: 'AUD' };
const branch = {
  id: 'branch-1',
  name: 'Main',
  country: 'AU',
  taxRegime: 'AU_GST',
  taxMode: 'INCLUSIVE',
  financialProfileRevision: 8,
};

describe('branch revision response exposure', () => {
  it('omits financialProfileRevision from full Settings while preserving branch fields', async () => {
    const prisma = {
      restaurant: { findUnique: jest.fn().mockResolvedValue(restaurant) },
      branch: { findFirst: jest.fn().mockResolvedValue(branch) },
    };
    const service = new SettingsService(prisma as never, {} as never);

    const response = await service.get('restaurant-1', 'branch-1');

    expect(response).toMatchObject({
      restaurant,
      branch: { id: 'branch-1', name: 'Main', country: 'AU' },
    });
    expect(response.branch).not.toHaveProperty('financialProfileRevision');
    expect(prisma.branch.findFirst).toHaveBeenCalledWith({
      where: { id: 'branch-1', restaurantId: 'restaurant-1' },
    });
  });

  it('omits revision from branch settings update responses', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'branch-1' }]),
      branch: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          gstNumber: null,
          country: 'AU',
          taxRegime: 'AU_GST',
          taxMode: 'INCLUSIVE',
          taxLabel: null,
          taxId: null,
        }),
        update: jest.fn().mockResolvedValue(branch),
      },
      branchTaxProfileVersion: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const prisma = {
      $transaction: jest.fn(
        (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
      ),
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new SettingsService(prisma as never, audit as never);

    const response = await service.updateBranch('branch-1', 'user-1', {
      name: 'Main',
    });

    expect(response).toMatchObject({
      id: 'branch-1',
      name: 'Main',
      country: 'AU',
    });
    expect(response).not.toHaveProperty('financialProfileRevision');
  });

  it('omits revision from authenticated branch list responses', async () => {
    const prisma = {
      branch: { findMany: jest.fn().mockResolvedValue([branch]) },
    };
    const controller = new BranchesController(prisma as never);

    const response = await controller.listBranches({
      restaurantId: 'restaurant-1',
      roleName: 'OWNER',
    } as never);

    expect(response).toEqual([
      {
        id: 'branch-1',
        name: 'Main',
        country: 'AU',
        taxRegime: 'AU_GST',
        taxMode: 'INCLUSIVE',
      },
    ]);
    expect(response[0]).not.toHaveProperty('financialProfileRevision');
  });

  it('projects active financial profile metadata without internal operation fields in display settings', async () => {
    const activeProfile = {
      country: 'AU',
      currency: 'AUD',
      locale: 'en-AU',
      timezone: 'Australia/Melbourne',
      taxRegime: 'AU_GST',
      taxMode: 'INCLUSIVE',
      standardTaxRate: '10',
      createOperationId: 'a121a00f-512f-4967-a78d-9f3e060ec62f',
      createPayloadHash: 'private-hash',
    };
    const displayBranch = {
      id: 'branch-1',
      name: 'Main',
      address: null,
      phone: null,
      gstNumber: null,
      country: 'IN',
      taxRegime: 'INDIA_GST',
      taxMode: 'EXCLUSIVE',
      taxLabel: null,
      taxId: null,
      taxProfileVersions: [activeProfile],
    };
    const prisma = {
      restaurant: {
        findUnique: jest.fn().mockResolvedValue({
          ...restaurant,
          timezone: 'Australia/Melbourne',
        }),
      },
      branch: { findFirst: jest.fn().mockResolvedValue(displayBranch) },
    };
    const service = new SettingsService(prisma as never, {} as never);

    const response = await service.getDisplay('restaurant-1', 'branch-1');

    expect(response.branch.financialProfile).toEqual({
      country: 'AU',
      currency: 'AUD',
      locale: 'en-AU',
      timezone: 'Australia/Melbourne',
      taxRegime: 'AU_GST',
      taxMode: 'INCLUSIVE',
      taxLabel: 'GST',
    });
    expect(JSON.stringify(response)).not.toContain('createOperationId');
    expect(JSON.stringify(response)).not.toContain('private-hash');
    expect(JSON.stringify(response)).not.toContain('financialProfileRevision');
  });
});
