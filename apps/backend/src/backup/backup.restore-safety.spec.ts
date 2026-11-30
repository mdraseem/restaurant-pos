import {
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { BackupService } from './backup.service';

describe('standalone restore safety', () => {
  it('rejects live restore before reading backup configuration or writing data', async () => {
    const prisma = { backupConfig: { findUnique: jest.fn() } };
    const audit = { record: jest.fn() };
    const service = new BackupService(
      prisma as never,
      audit as never,
      {} as never,
    );
    await expect(
      service.restore({ roleName: 'OWNER' } as never, 'backup', {
        confirm: 'RESTORE',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(prisma.backupConfig.findUnique).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('retains the owner authorization check', async () => {
    const service = new BackupService({} as never, {} as never, {} as never);
    await expect(
      service.restore({ roleName: 'ADMINISTRATOR' } as never, 'backup', {
        confirm: 'RESTORE',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
