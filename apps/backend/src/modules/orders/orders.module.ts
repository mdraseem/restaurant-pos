import { Module } from '@nestjs/common';
import { AuditModule } from '../../audit/audit.module';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { NotificationsModule } from '../../notifications/notifications.module';
import { GiftCardsModule } from '../gift-cards/gift-cards.module';
import { InventoryModule } from '../inventory/inventory.module';
import { MarketingModule } from '../marketing/marketing.module';
import { ReferralsModule } from '../referrals/referrals.module';
import { VerifactuModule } from '../verifactu/verifactu.module';
import { KotPrintService } from './kot-print.service';
import { FiscalDocumentsService } from './fiscal-documents.service';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { OrderAdjustmentsService } from './order-adjustments.service';
import { ScheduledOrdersService } from './scheduled-orders.service';
import { CashShiftsModule } from '../cash-shifts/cash-shifts.module';
import { SettingsModule } from '../settings/settings.module';

@Module({
  imports: [
    GiftCardsModule,
    InventoryModule,
    AuditModule,
    NotificationsModule,
    MarketingModule,
    VerifactuModule,
    ReferralsModule,
    CashShiftsModule,
    SettingsModule,
  ],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    FiscalDocumentsService,
    OrderAdjustmentsService,
    KotPrintService,
    ScheduledOrdersService,
    BranchAccessService,
  ],
  exports: [OrdersService, KotPrintService],
})
export class OrdersModule {}
