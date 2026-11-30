import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UsePipes,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  taxProfileCreateSchema,
  taxProfileActivateSchema,
  type SessionUser,
  type TaxProfileCreateDto,
  type TaxProfileActivateDto,
} from '@nodedr-restaurant/types';
import { Auth } from '../../common/decorators/auth.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { TaxProfilesService } from './tax-profiles.service';

@ApiTags('tax-profiles')
@Controller('v1/tax-profiles')
export class TaxProfilesController {
  constructor(
    private readonly profiles: TaxProfilesService,
    private readonly branchAccess: BranchAccessService,
  ) {}

  @Auth('settings.manage')
  @Get('intents')
  async discoverIntents(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string) {
    await this.branchAccess.assertAssignedAccess(user.id, user.restaurantId, branchId);
    return this.profiles.discoverIntent(branchId, user.id);
  }

  @Auth('settings.manage')
  @Post('intents')
  async prepareIntent(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string, @Body() body: { generation: number; profile: TaxProfileCreateDto }) {
    await this.branchAccess.assertAssignedAccess(user.id, user.restaurantId, branchId);
    const parsed = taxProfileCreateSchema.safeParse(body?.profile);
    if (!parsed.success) throw new BadRequestException('Invalid financial profile');
    return this.profiles.prepareIntent(branchId, user.id, body.generation, parsed.data);
  }

  @Auth('settings.manage')
  @Post('intents/:operationId/execute')
  async executeIntent(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string, @Param('operationId') operationId: string) {
    await this.branchAccess.assertAssignedAccess(user.id, user.restaurantId, branchId);
    return this.profiles.executeIntent(branchId, user.id, operationId);
  }

  @Auth('settings.manage')
  @Post('intents/reconcile-empty')
  async reconcileEmptyIntent(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string, @Body() body: { generation: number }) {
    await this.branchAccess.assertAssignedAccess(user.id, user.restaurantId, branchId);
    return this.profiles.reconcileEmptyIntent(branchId, user.id, body?.generation);
  }

  @Auth('settings.manage')
  @Post('intents/:operationId/cancel')
  async cancelIntent(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string, @Param('operationId') operationId: string) {
    await this.branchAccess.assertAssignedAccess(user.id, user.restaurantId, branchId);
    return this.profiles.cancelIntent(branchId, user.id, operationId, user.roleName === 'OWNER');
  }

  @Auth('settings.manage')
  @Get('current')
  async current(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
  ) {
    await this.branchAccess.assertAssignedAccess(
      user.id,
      user.restaurantId,
      branchId,
    );
    return this.profiles.getCurrent(branchId);
  }

  @Auth('settings.manage')
  @Get('current-state')
  async currentState(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string) {
    await this.branchAccess.assertAssignedAccess(user.id, user.restaurantId, branchId);
    return this.profiles.getCurrentState(branchId);
  }

  @Auth('settings.manage')
  @Get('versions')
  async versions(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
  ) {
    await this.branchAccess.assertAssignedAccess(
      user.id,
      user.restaurantId,
      branchId,
    );
    return this.profiles.list(branchId);
  }

  @Auth('settings.manage')
  @Post('versions')
  @UsePipes(new ZodValidationPipe(taxProfileCreateSchema))
  async create(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Body() body: TaxProfileCreateDto,
  ) {
    await this.branchAccess.assertAssignedAccess(
      user.id,
      user.restaurantId,
      branchId,
    );
    return this.profiles.createAndActivate(branchId, user.id, body);
  }

  @Auth('settings.manage')
  @Post('versions/:version/activate')
  @UsePipes(new ZodValidationPipe(taxProfileActivateSchema))
  async activate(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Param('version') versionParam: string,
    @Body() body: TaxProfileActivateDto,
  ) {
    const version = Number(versionParam);
    if (!Number.isSafeInteger(version) || version < 1) {
      throw new BadRequestException(
        'Tax profile version must be a positive integer',
      );
    }
    await this.branchAccess.assertAssignedAccess(
      user.id,
      user.restaurantId,
      branchId,
    );
    return this.profiles.activate(branchId, version, user.id, body.expectedRevision);
  }
}
