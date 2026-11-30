import { Module } from '@nestjs/common';
import { AuditModule } from '../../audit/audit.module';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { CashShiftsController } from './cash-shifts.controller';
import { CashShiftsService } from './cash-shifts.service';

@Module({ imports: [AuditModule], controllers: [CashShiftsController], providers: [CashShiftsService, BranchAccessService], exports: [CashShiftsService] })
export class CashShiftsModule {}
