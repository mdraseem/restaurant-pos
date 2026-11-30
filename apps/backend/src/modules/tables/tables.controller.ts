import {
  Body,
  BadRequestException,
  Controller,
  Delete,
  Get,
  Headers,
  HttpException,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UsePipes,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  bulkTableCreateSchema,
  floorSchema,
  floorUpdateSchema,
  tableSchema,
  tableUpdateSchema,
  tableLayoutUpdateSchema,
  restoreFloorLayoutSchema,
  saveFloorLayoutSchema,
  type SessionUser,
  type TableLayoutUpdateDto,
} from '@nodedr-restaurant/types';
import { z } from 'zod';
import { Auth } from '../../common/decorators/auth.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { TablesService } from './tables.service';
import { FloorLayoutService } from './floor-layout.service';

@ApiTags('tables')
@Controller('v1/tables')
export class TablesController {
  constructor(
    private readonly tablesService: TablesService,
    private readonly floorLayouts: FloorLayoutService,
    private readonly branchAccess: BranchAccessService,
  ) {}

  @Auth('tables.view')
  @Get('floors/:floorId/layout')
  async getFloorLayout(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Param('floorId') floorId: string,
  ) {
    await this.branchAccess.assertAssignedAccess(
      user.id,
      user.restaurantId,
      branchId,
    );
    return this.floorLayouts.get(branchId, floorId);
  }

  @Auth('tables.manage')
  @Get('floors/:floorId/layout/revisions')
  async listFloorLayoutRevisions(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Query('limit') limit: string | undefined,
    @Param('floorId') floorId: string,
  ) {
    await this.branchAccess.assertAssignedAccess(
      user.id,
      user.restaurantId,
      branchId,
    );
    const parsed = limit === undefined ? 50 : Number(limit);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100)
      throw new BadRequestException('limit must be an integer from 1 to 100');
    return this.floorLayouts.listRevisions(branchId, floorId, parsed);
  }

  @Auth('tables.manage')
  @Get('floors/:floorId/layout/revisions/:revision')
  async previewFloorLayoutRevision(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Param('floorId') floorId: string,
    @Param('revision') revision: string,
  ) {
    await this.branchAccess.assertAssignedAccess(
      user.id,
      user.restaurantId,
      branchId,
    );
    return this.floorLayouts.previewRevision(
      branchId,
      floorId,
      this.revisionNumber(revision),
    );
  }

  @Auth('tables.manage')
  @Patch('floors/:floorId/layout')
  @UsePipes(new ZodValidationPipe(saveFloorLayoutSchema))
  async saveFloorLayout(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Param('floorId') floorId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown,
  ) {
    await this.branchAccess.assertAssignedAccess(
      user.id,
      user.restaurantId,
      branchId,
    );
    return this.floorLayouts.save(
      branchId,
      floorId,
      user.id,
      this.expectedRevision(ifMatch, floorId),
      body as never,
    );
  }

  @Auth('tables.manage')
  @Post('floors/:floorId/layout/revisions/:revision/restore')
  @UsePipes(new ZodValidationPipe(restoreFloorLayoutSchema))
  async restoreFloorLayoutRevision(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Param('floorId') floorId: string,
    @Param('revision') revision: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown,
  ) {
    await this.branchAccess.assertAssignedAccess(
      user.id,
      user.restaurantId,
      branchId,
    );
    return this.floorLayouts.restore(
      branchId,
      floorId,
      user.id,
      this.expectedRevision(ifMatch, floorId),
      this.revisionNumber(revision),
      body as never,
      user.permissions.includes('settings.manage'),
    );
  }

  @Auth('tables.view')
  @Get('requests')
  async listRequests(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.tablesService.listOpenRequests(branchId);
  }

  @Auth('tables.view', 'orders.edit')
  @Patch('requests/:id/resolve')
  async resolveRequest(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Param('id') id: string,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.tablesService.resolveRequest(branchId, id);
  }

  @Auth('tables.view')
  @Get('floors')
  async listFloors(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.tablesService.listFloors(branchId);
  }

  @Auth('tables.manage')
  @Post('floors')
  @UsePipes(new ZodValidationPipe(floorSchema))
  async createFloor(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Body() body: unknown,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.tablesService.createFloor(branchId, body as never);
  }

  @Auth('tables.manage')
  @Post()
  @UsePipes(new ZodValidationPipe(tableSchema))
  async createTable(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Body() body: unknown,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.tablesService.createTable(branchId, body as never, user.id);
  }

  @Auth('tables.manage')
  @Post('bulk')
  @UsePipes(new ZodValidationPipe(bulkTableCreateSchema))
  async createTables(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Body() body: unknown,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.tablesService.createTables(branchId, body as never, user.id);
  }

  @Auth('tables.manage')
  @Patch('floors/:id')
  @UsePipes(new ZodValidationPipe(floorUpdateSchema))
  async updateFloor(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.tablesService.updateFloor(branchId, id, body as never);
  }

  @Auth('tables.manage')
  @Patch('layout')
  @UsePipes(new ZodValidationPipe(z.array(tableLayoutUpdateSchema)))
  async updateLayout(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Body() body: TableLayoutUpdateDto[],
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.tablesService.updateTableLayout(branchId, body, user.id);
  }

  @Auth('tables.manage')
  @Patch(':id')
  @UsePipes(new ZodValidationPipe(tableUpdateSchema))
  async updateTable(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.tablesService.updateTable(branchId, id, body as never, user.id);
  }

  @Auth('tables.view', 'orders.edit')
  @Patch(':id/status')
  async updateStatus(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Param('id') id: string,
    @Body() body: { status: never; assignedWaiterId?: string },
  ) {
    await this.branchAccess.assertAssignedAccess(
      user.id,
      user.restaurantId,
      branchId,
    );
    return this.tablesService.updateTableStatus(
      branchId,
      id,
      body.status,
      body.assignedWaiterId,
    );
  }

  @Auth('tables.manage')
  @Post(':id/qr-token')
  async rotateQrToken(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Param('id') id: string,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.tablesService.rotateQrToken(branchId, id);
  }

  @Auth('tables.manage')
  @Delete(':id')
  async deleteTable(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Param('id') id: string,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.tablesService.deleteTable(branchId, id, user.id);
  }

  private revisionNumber(value: string): number {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1)
      throw new BadRequestException('revision must be a positive integer');
    return parsed;
  }

  private expectedRevision(
    ifMatch: string | undefined,
    floorId: string,
  ): number {
    const match = ifMatch?.match(
      new RegExp(`^"floor-layout:${floorId}:(\\d+)"$`),
    );
    if (!match)
      throw new HttpException(
        'If-Match must contain the current floor-layout revision token',
        HttpStatus.PRECONDITION_REQUIRED,
      );
    const parsed = Number(match[1]);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw new BadRequestException(
        'If-Match revision must be a non-negative integer',
      );
    }
    return parsed;
  }
}
