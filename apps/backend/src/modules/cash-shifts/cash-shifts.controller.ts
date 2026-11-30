import { Body, Controller, Get, Param, Post, Query, UsePipes } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { cashDrawerSchema, cashMovementSchema, closeCashShiftSchema, openCashShiftSchema, type CashDrawerDto, type CashMovementDto, type CloseCashShiftDto, type OpenCashShiftDto, type SessionUser } from '@nodedr-restaurant/types';
import { Auth } from '../../common/decorators/auth.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { CashShiftsService } from './cash-shifts.service';

@ApiTags('cash-shifts')
@Controller('v1/cash-shifts')
@Auth('accounting.manage')
export class CashShiftsController {
  constructor(private readonly cashShifts: CashShiftsService, private readonly branchAccess: BranchAccessService) {}
  private async access(user: SessionUser, branchId: string) { await this.branchAccess.assertAssignedAccess(user.id, user.restaurantId, branchId); }

  @Get('drawers') async drawers(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string) { await this.access(user, branchId); return this.cashShifts.listDrawers(branchId); }
  @Post('drawers') @UsePipes(new ZodValidationPipe(cashDrawerSchema)) async createDrawer(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string, @Body() body: CashDrawerDto) { await this.access(user, branchId); return this.cashShifts.createDrawer(branchId, body); }
  @Post('open') @UsePipes(new ZodValidationPipe(openCashShiftSchema)) async open(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string, @Body() body: OpenCashShiftDto) { await this.access(user, branchId); return this.cashShifts.open(branchId, user.id, body); }
  @Get(':id') async detail(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string, @Param('id') id: string) { await this.access(user, branchId); return this.cashShifts.detail(branchId, id); }
  @Post(':id/movements') @UsePipes(new ZodValidationPipe(cashMovementSchema)) async movement(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string, @Param('id') id: string, @Body() body: CashMovementDto) { await this.access(user, branchId); return this.cashShifts.addMovement(branchId, id, user.id, body); }
  @Post(':id/close') @UsePipes(new ZodValidationPipe(closeCashShiftSchema)) async close(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string, @Param('id') id: string, @Body() body: CloseCashShiftDto) { await this.access(user, branchId); return this.cashShifts.close(branchId, id, user.id, body); }
}
