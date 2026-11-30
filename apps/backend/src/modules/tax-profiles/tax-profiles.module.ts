import { Module } from '@nestjs/common';
import { AuditModule } from '../../audit/audit.module';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { TaxProfilesController } from './tax-profiles.controller';
import { TaxProfilesService } from './tax-profiles.service';

@Module({
  imports: [AuditModule],
  controllers: [TaxProfilesController],
  providers: [TaxProfilesService, BranchAccessService],
  exports: [TaxProfilesService],
})
export class TaxProfilesModule {}
