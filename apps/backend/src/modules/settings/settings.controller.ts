import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  Res,
  UseInterceptors,
  UsePipes,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import {
  branchSettingsSchema,
  posTerminalSchema,
  updatePosTerminalSchema,
  terminalEnrollmentSchema,
  resolveTerminalEnrollmentSchema,
  activateTerminalSessionSchema,
  restaurantSettingsSchema,
  type SessionUser,
} from '@nodedr-restaurant/types';
import { Auth } from '../../common/decorators/auth.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { BranchAccessService } from '../../common/services/branch-access.service';
import {
  assertValidImageSignature,
  imageUploadOptions,
} from '../../common/upload/image-upload.config';
import { SettingsService } from './settings.service';

@ApiTags('settings')
@Controller('v1/settings')
export class SettingsController {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly branchAccess: BranchAccessService,
  ) {}

  private assertTrustedBrowserOrigin(origin: string | undefined) {
    if (!origin) return;
    const allowedOrigins = (process.env.CORS_ORIGIN ?? 'http://localhost:1995')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    if (!allowedOrigins.includes(origin)) {
      throw new ForbiddenException('Untrusted request origin');
    }
  }

  @Auth()
  @Get('display')
  async getDisplay(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.settingsService.getDisplay(user.restaurantId, branchId);
  }

  @Auth('settings.manage')
  @Get()
  async get(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.settingsService.get(user.restaurantId, branchId);
  }

  @Auth('settings.manage')
  @Patch('restaurant')
  @UsePipes(new ZodValidationPipe(restaurantSettingsSchema))
  async updateRestaurant(
    @CurrentUser() user: SessionUser,
    @Body() body: unknown,
  ) {
    return this.settingsService.updateRestaurant(
      user.restaurantId,
      user.id,
      body as never,
    );
  }

  @Auth('settings.manage')
  @Post('restaurant/logo')
  @UseInterceptors(FileInterceptor('file', imageUploadOptions))
  uploadRestaurantLogo(@UploadedFile() file?: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }
    // See menu.controller.ts's uploadItemImage — same rationale for
    // checking the bytes on disk before this URL is saved and served back
    // publicly as the restaurant's branding.
    assertValidImageSignature(file.path);
    return { url: `/api/uploads/${file.filename}` };
  }

  @Auth('settings.manage')
  @Patch('branch')
  @UsePipes(new ZodValidationPipe(branchSettingsSchema))
  async updateBranch(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Body() body: unknown,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.settingsService.updateBranch(branchId, user.id, body as never);
  }

  @Auth('settings.manage')
  @Get('terminals')
  async terminals(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string) {
    await this.branchAccess.assertAssignedAccess(user.id, user.restaurantId, branchId);
    return this.settingsService.listTerminals(branchId);
  }

  @Auth('settings.manage')
  @Post('terminals')
  @UsePipes(new ZodValidationPipe(posTerminalSchema))
  async createTerminal(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string, @Body() body: unknown) {
    await this.branchAccess.assertAssignedAccess(user.id, user.restaurantId, branchId);
    return this.settingsService.createTerminal(branchId, user.id, body as never);
  }

  @Auth('settings.manage')
  @Patch('terminals/:id')
  @UsePipes(new ZodValidationPipe(updatePosTerminalSchema))
  async updateTerminal(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string, @Param('id') id: string, @Body() body: unknown) {
    await this.branchAccess.assertAssignedAccess(user.id, user.restaurantId, branchId);
    return this.settingsService.updateTerminal(branchId, id, user.id, body as never);
  }

  @Auth('settings.manage')
  @Post('terminals/:id/enrollments') @UsePipes(new ZodValidationPipe(terminalEnrollmentSchema))
  async enroll(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string, @Param('id') id: string, @Body() body: unknown) {
    await this.branchAccess.assertAssignedAccess(user.id, user.restaurantId, branchId);
    return this.settingsService.createEnrollment(branchId, id, user.id, body as never);
  }
  @Auth('settings.manage')
  @Get('terminals/:id/enrollments')
  async enrollments(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string, @Param('id') id: string) {
    await this.branchAccess.assertAssignedAccess(user.id, user.restaurantId, branchId);
    return this.settingsService.listEnrollments(branchId, id);
  }
  @Auth('settings.manage')
  @Patch('terminal-enrollments/:id/revoke')
  async revoke(@CurrentUser() user: SessionUser, @Query('branchId') branchId: string, @Param('id') id: string) {
    await this.branchAccess.assertAssignedAccess(user.id, user.restaurantId, branchId);
    return this.settingsService.revokeEnrollment(branchId, id, user.id);
  }
  @Auth()
  @Post('terminal-enrollments/resolve') @UsePipes(new ZodValidationPipe(resolveTerminalEnrollmentSchema))
  async resolveEnrollment(@CurrentUser() user: SessionUser, @Body() body: unknown) {
    return this.settingsService.resolveEnrollment(user, body as never);
  }
  @Auth()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('terminal-session/activate') @UsePipes(new ZodValidationPipe(activateTerminalSessionSchema))
  async activateTerminalSession(@CurrentUser() user: SessionUser, @Body() body: unknown, @Headers('origin') origin: string | undefined, @Res({ passthrough: true }) res: Response) {
    this.assertTrustedBrowserOrigin(origin);
    const token = await this.settingsService.activateTerminalSession(user, body as never);
    res.setHeader('Cache-Control', 'no-store');
    res.cookie('nodedr_terminal', token, { httpOnly: true, sameSite: 'lax', secure: process.env.COOKIE_SECURE === 'true', path: '/api', maxAge: 8 * 60 * 60 * 1000 });
    return { ok: true };
  }
  @Auth()
  @Get('terminal-session')
  async terminalSession(@CurrentUser() user: SessionUser, @Req() req: { cookies?: Record<string, string> }) { return this.settingsService.resolveTerminalSession(user, req.cookies?.nodedr_terminal); }
  @Auth()
  @Post('terminal-session/deactivate')
  async deactivateTerminalSession(@CurrentUser() user: SessionUser, @Req() req: { cookies?: Record<string, string> }, @Headers('origin') origin: string | undefined, @Res({ passthrough: true }) res: Response) {
    this.assertTrustedBrowserOrigin(origin);
    await this.settingsService.deactivateTerminalSession(user, req.cookies?.nodedr_terminal);
    res.clearCookie('nodedr_terminal', { httpOnly: true, sameSite: 'lax', secure: process.env.COOKIE_SECURE === 'true', path: '/api' });
    return { ok: true };
  }

  @Auth('settings.manage')
  @Post('kiosk/:action')
  async setKiosk(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Param('action') action: string,
  ) {
    if (action !== 'enable' && action !== 'rotate' && action !== 'disable') {
      throw new BadRequestException('Unknown kiosk action');
    }
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.settingsService.setKioskToken(branchId, user.id, action);
  }
}
