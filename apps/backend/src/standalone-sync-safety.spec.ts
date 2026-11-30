import 'reflect-metadata';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { AppModule } from './app.module';
import { StandaloneSyncSafetyCheck } from './standalone-sync-safety';
import { SyncModule } from './sync/sync.module';
import { RealtimeModule } from './realtime/realtime.module';
import { BackupModule } from './backup/backup.module';
import { AuthModule } from './auth/auth.module';
import { RestaurantsModule } from './modules/restaurants/restaurants.module';
import { OrdersModule } from './modules/orders/orders.module';
import { KdsModule } from './modules/kds/kds.module';
import { PublicModule } from './modules/public/public.module';
import { CashShiftsModule } from './modules/cash-shifts/cash-shifts.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { AccountingModule } from './modules/accounting/accounting.module';
import { TaxProfilesModule } from './modules/tax-profiles/tax-profiles.module';

function fixture(mode: string | undefined, enabled: boolean | null) {
  const config = { get: jest.fn().mockReturnValue(mode) };
  const prisma = {
    syncState: {
      findUnique: jest
        .fn()
        .mockResolvedValue(enabled === null ? null : { enabled }),
    },
    $executeRaw: jest.fn(),
    $executeRawUnsafe: jest.fn(),
  };
  return {
    config,
    prisma,
    check: new StandaloneSyncSafetyCheck(config as never, prisma as never),
  };
}

describe('standalone sync isolation', () => {
  it.each([undefined, 'standalone'])(
    'accepts standalone mode %s with disabled sync',
    async (mode) => {
      const f = fixture(mode, false);
      await expect(f.check.onModuleInit()).resolves.toBeUndefined();
      expect(f.prisma.syncState.findUnique).toHaveBeenCalledWith({
        where: { id: 1 },
        select: { enabled: true },
      });
      expect(f.prisma.$executeRaw).not.toHaveBeenCalled();
      expect(f.prisma.$executeRawUnsafe).not.toHaveBeenCalled();
    },
  );

  it.each(['sync', '', 'STANDALONE', 'invalid'])(
    'rejects deployment mode %s before reading state',
    async (mode) => {
      const f = fixture(mode, false);
      await expect(f.check.onModuleInit()).rejects.toThrow('DEPLOYMENT_MODE');
      expect(f.prisma.syncState.findUnique).not.toHaveBeenCalled();
    },
  );

  it.each([true, null])(
    'rejects enabled or missing sync state: %s',
    async (enabled) => {
      const f = fixture(undefined, enabled);
      await expect(f.check.onModuleInit()).rejects.toThrow('Refusing to start');
      expect(f.prisma.$executeRaw).not.toHaveBeenCalled();
      expect(f.prisma.$executeRawUnsafe).not.toHaveBeenCalled();
    },
  );

  it('fails closed without exposing database errors', async () => {
    const f = fixture(undefined, false);
    f.prisma.syncState.findUnique.mockRejectedValue(
      new Error('private detail'),
    );
    await expect(f.check.onModuleInit()).rejects.toThrow('unable to verify');
    await expect(f.check.onModuleInit()).rejects.not.toThrow('private detail');
  });

  it('does not schedule sync work or make an outbound request', async () => {
    const timer = jest.spyOn(global, 'setInterval');
    const fetchSpy = jest.spyOn(global, 'fetch');
    try {
      await fixture(undefined, false).check.onModuleInit();
      expect(timer).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      timer.mockRestore();
      fetchSpy.mockRestore();
    }
  });

  it('excludes the sync module and retains core modules in the app graph', () => {
    const imports = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      AppModule,
    ) as unknown[];
    expect(imports).not.toContain(SyncModule);
    for (const module of [
      RealtimeModule,
      BackupModule,
      AuthModule,
      RestaurantsModule,
      OrdersModule,
      KdsModule,
      PublicModule,
      CashShiftsModule,
      InventoryModule,
      AccountingModule,
      TaxProfilesModule,
    ]) {
      expect(imports).toContain(module);
    }
    const providers = Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      AppModule,
    ) as unknown[];
    expect(providers).toContain(StandaloneSyncSafetyCheck);
  });
});
