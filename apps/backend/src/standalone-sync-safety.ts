import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from './prisma/prisma.service';

@Injectable()
export class StandaloneSyncSafetyCheck implements OnModuleInit {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async onModuleInit(): Promise<void> {
    const mode = this.config.get<string>('DEPLOYMENT_MODE');
    if (mode !== undefined && mode !== 'standalone') {
      throw new Error(
        'Refusing to start: DEPLOYMENT_MODE must be standalone or unset.',
      );
    }

    let state: { enabled: boolean } | null;
    try {
      state = await this.prisma.syncState.findUnique({
        where: { id: 1 },
        select: { enabled: true },
      });
    } catch {
      throw new Error(
        'Refusing to start: unable to verify the persisted sync state. Check database connectivity and schema before starting standalone mode.',
      );
    }
    if (!state || state.enabled !== false) {
      throw new Error(
        'Refusing to start: sync is enabled or its state is missing. Reconcile the existing sync configuration and pending changes using an authorized procedure before starting standalone mode.',
      );
    }
  }
}
