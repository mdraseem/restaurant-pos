import { createHash, randomBytes } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  resolveTaxLabel,
  TAX_REGIME_PRESETS,
  type BranchSettingsDto,
  type RestaurantSettingsDto,
  type PosTerminalDto,
  type UpdatePosTerminalDto,
  type SessionUser,
  type TaxRegime,
} from '@nodedr-restaurant/types';
import { AuditService } from '../../audit/audit.service';
import { resolveNewOrderFinancialContext } from '../../common/financial/financial-context';
import { lockRestaurantFinancialState } from '../../common/financial/restaurant-coordination';
import { PrismaService } from '../../prisma/prisma.service';
import { Prisma } from '@prisma/client';

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // Read-only slice for every signed-in role (shell branding, checkout UPI QR,
  // tax label, discount rules). Deliberately an allow-list: no kiosk token,
  // printer connection, integration or sync settings.
  async getDisplay(restaurantId: string, branchId: string) {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: {
        id: true,
        name: true,
        legalName: true,
        logoUrl: true,
        currency: true,
        timezone: true,
        defaultCountry: true,
        upiVpa: true,
        upiPayeeName: true,
        loyaltyPointValue: true,
        loyaltyEarnPerCurrency: true,
        maxManualDiscountPercent: true,
        requireDiscountReason: true,
      },
    });
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, restaurantId },
      select: {
        id: true,
        name: true,
        address: true,
        phone: true,
        gstNumber: true,
        country: true,
        taxRegime: true,
        taxMode: true,
        taxLabel: true,
        taxId: true,
        defaultTaxRatePercent: true,
        taxProfileVersions: {
          where: { retiredAt: null },
          orderBy: { version: 'desc' },
          take: 1,
          select: {
            country: true,
            currency: true,
            locale: true,
            timezone: true,
            taxRegime: true,
            taxMode: true,
            standardTaxRate: true,
          },
        },
      },
    });
    if (!restaurant || !branch) {
      throw new NotFoundException('Restaurant or branch not found');
    }
    const { taxProfileVersions, ...branchSettings } = branch;
    const activeProfile = taxProfileVersions[0] ?? null;
    const resolution = activeProfile
      ? resolveNewOrderFinancialContext({
          activeProfile,
          legacyBranch: {
            country: branch.country,
            currency: restaurant.currency,
            locale: `en-${branch.country}`,
            timezone: restaurant.timezone,
            taxRegime: branch.taxRegime,
            taxMode: branch.taxMode,
            taxId: branch.taxId,
            gstNumber: branch.gstNumber,
          },
        })
      : null;
    if (resolution?.status === 'INVALID') {
      throw new ServiceUnavailableException(
        'Active financial profile is unavailable',
      );
    }
    const financialProfile = resolution
      ? {
          country: resolution.context.country,
          currency: resolution.context.currency,
          locale: resolution.context.locale,
          timezone: resolution.context.timezone,
          taxRegime: resolution.context.taxRegime,
          taxMode: resolution.context.taxMode,
          taxLabel:
            resolution.context.taxRegime === 'AU_GST'
              ? 'GST'
              : resolveTaxLabel(
                  resolution.context.taxRegime as TaxRegime,
                  null,
                  resolution.context.country,
                ),
        }
      : null;
    return {
      restaurant,
      branch: {
        ...branchSettings,
        financialProfile,
      },
    };
  }

  async get(restaurantId: string, branchId: string) {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
    });
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, restaurantId },
    });
    if (!restaurant || !branch) {
      throw new NotFoundException('Restaurant or branch not found');
    }
    const settingsBranch = { ...branch };
    Reflect.deleteProperty(settingsBranch, 'financialProfileRevision');
    return { restaurant, branch: settingsBranch };
  }

  private async hasStoredMonetaryData(restaurantId: string, tx: Prisma.TransactionClient) {
    const inRestaurant = { branch: { restaurantId } };
    const records = await Promise.all([
      tx.menuItem.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.modifier.findFirst({ where: { group: inRestaurant }, select: { id: true } }),
      tx.ingredient.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.order.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.payment.findFirst({ where: { order: inRestaurant }, select: { id: true } }),
      tx.refund.findFirst({ where: { order: inRestaurant }, select: { id: true } }),
      tx.giftCard.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.giftCardRedemption.findFirst({ where: { order: inRestaurant }, select: { id: true } }),
      tx.customer.findFirst({
        where: { ...inRestaurant, OR: [{ loyaltyPoints: { not: 0 } }, { walletBalance: { not: 0 } }] },
        select: { id: true },
      }),
      tx.branchTaxProfileVersion.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.orderFinancialContext.findFirst({ where: { order: inRestaurant }, select: { id: true } }),
      tx.orderAdjustment.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.fiscalDocument.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.reservation.findFirst({ where: { ...inRestaurant, deposit: { not: null } }, select: { id: true } }),
      tx.deliveryZone.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.staffPay.findFirst({ where: { user: { restaurantId } }, select: { userId: true } }),
      tx.payrollRun.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.expense.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.cashShift.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.cashMovement.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.cashClosing.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.coupon.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.promotion.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.purchaseOrder.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.goodsReceipt.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.supplierQuotation.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.supplierInvoice.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.supplierPayment.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.stockBatch.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.wasteLog.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.serviceLog.findFirst({ where: { equipment: inRestaurant }, select: { id: true } }),
      tx.budget.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.bankTransaction.findFirst({ where: inRestaurant, select: { id: true } }),
      tx.stockTransfer.findFirst({ where: { restaurantId }, select: { id: true } }),
    ]);
    return records.some((record) => record !== null);
  }

  async updateRestaurant(
    restaurantId: string,
    userId: string,
    dto: RestaurantSettingsDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      if (dto.currency !== undefined) {
        await lockRestaurantFinancialState(tx, restaurantId, 'exclusive');
      }
      const current = await tx.restaurant.findUnique({
        where: { id: restaurantId },
        select: { currency: true, defaultCountry: true, upiVpa: true },
      });
      if (!current) throw new NotFoundException('Restaurant not found');

      const nextCurrency = dto.currency ?? current.currency;
      if (dto.currency && dto.currency !== current.currency) {
        const prepared = await tx.financialProfileCreationIntent.findFirst({
          where: { restaurantId, status: 'PREPARED' }, select: { branchId: true },
        });
        if (prepared) throw new ConflictException('Resolve the prepared financial operation before changing currency.');
        // Amounts are not exchange-rate converted. Once any amount-bearing
        // record or financial profile exists, changing this value would relabel
        // present balances or historical snapshots.
        if (await this.hasStoredMonetaryData(restaurantId, tx)) {
          throw new BadRequestException(
            'Currency cannot change after financial data exists. Create a new restaurant configuration instead.',
          );
        }
      }

      const requestedDefaultCountry: string | null | undefined =
        dto.defaultCountry;
      const nextCountry =
        requestedDefaultCountry === undefined
          ? current.defaultCountry
          : requestedDefaultCountry;
      const nextUpiVpa = dto.upiVpa === undefined ? current.upiVpa : dto.upiVpa;
      // A legacy NULL country is retained as-is. UPI may remain on a legacy
      // record, but enabling it or moving an existing configuration away from
      // INR/India is refused rather than producing a non-NPCI QR code.
      if (
        nextUpiVpa &&
        nextCountry !== null &&
        (nextCountry !== 'IN' || nextCurrency !== 'INR')
      ) {
        throw new BadRequestException(
          'UPI is available only for India (IN) with INR currency',
        );
      }
      if (
        dto.upiVpa &&
        dto.upiVpa !== current.upiVpa &&
        (nextCountry !== 'IN' || nextCurrency !== 'INR')
      ) {
        throw new BadRequestException(
          'Configure India (IN) and INR before enabling UPI',
        );
      }
      const updated = await tx.restaurant.update({
        where: { id: restaurantId },
        data: dto,
      });
      await this.audit.record({
        userId,
        action: 'settings.restaurant_updated',
        entity: 'Restaurant',
        entityId: restaurantId,
        metadata: { changes: dto },
      }, tx);
      return updated;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 10000 });
  }

  async updateBranch(branchId: string, userId: string, dto: BranchSettingsDto) {
    if (
      dto.kioskDineInEnabled !== undefined ||
      dto.kioskTakeawayEnabled !== undefined
    ) {
      const current = await this.prisma.branch.findUnique({
        where: { id: branchId },
        select: { kioskDineInEnabled: true, kioskTakeawayEnabled: true },
      });
      const dineIn = dto.kioskDineInEnabled ?? current?.kioskDineInEnabled;
      const takeaway =
        dto.kioskTakeawayEnabled ?? current?.kioskTakeawayEnabled;
      if (!dineIn && !takeaway) {
        throw new BadRequestException(
          'The kiosk needs at least one of dine-in or takeaway',
        );
      }
    }
    if (dto.printerConnection === 'NETWORK' || dto.printerHost !== undefined) {
      const current = await this.prisma.branch.findUnique({
        where: { id: branchId },
        select: { printerConnection: true, printerHost: true },
      });
      const connection = dto.printerConnection ?? current?.printerConnection;
      const host =
        dto.printerHost !== undefined ? dto.printerHost : current?.printerHost;
      if (connection === 'NETWORK' && !host) {
        throw new BadRequestException(
          'Enter the printer address (IP or host name) for network printing',
        );
      }
    }
    // Picking a new regime without also stating a mode gets that regime's
    // own default (INDIA_GST/EU_VAT/ES_IVA -> inclusive, US_SALES_TAX ->
    // exclusive) — a picker that silently kept the old mode across a
    // regime switch would quietly mis-price every item on that branch.
    const data =
      dto.taxRegime && dto.taxMode === undefined
        ? { ...dto, taxMode: TAX_REGIME_PRESETS[dto.taxRegime].defaultMode }
        : dto;
    return this.prisma.$transaction(async (tx) => {
      await this.lockBranchForFinancialSettingsUpdate(tx, branchId);
      const current = await tx.branch.findUniqueOrThrow({
        where: { id: branchId },
        select: {
          gstNumber: true,
          country: true,
          taxRegime: true,
          taxMode: true,
          taxLabel: true,
          taxId: true,
        },
      });
      const activeProfile = await tx.branchTaxProfileVersion.findFirst({
        where: { branchId, retiredAt: null },
        select: { id: true },
      });
      if (activeProfile && this.changesLegacyFinancialSettings(data, current)) {
        throw new ConflictException(
          'Legacy financial settings cannot be changed while an active financial profile exists.',
        );
      }
      if (this.changesLegacyFinancialSettings(data, current) && await tx.financialProfileCreationIntent.findFirst({ where: { branchId, status: 'PREPARED' }, select: { branchId: true } })) {
        throw new ConflictException('Resolve the prepared financial operation before changing legacy financial settings.');
      }

      const updated = await tx.branch.update({
        where: { id: branchId },
        data,
      });
      await this.audit.record(
        {
          userId,
          action: 'settings.branch_updated',
          entity: 'Branch',
          entityId: branchId,
          metadata: { changes: dto },
        },
        tx,
      );
      const settingsBranch = { ...updated };
      Reflect.deleteProperty(settingsBranch, 'financialProfileRevision');
      return settingsBranch;
    });
  }

  private async lockBranchForFinancialSettingsUpdate(
    tx: Prisma.TransactionClient,
    branchId: string,
  ) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "branches" WHERE "id" = ${branchId} FOR UPDATE
    `;
    if (rows.length === 0) throw new NotFoundException('Branch not found');
  }

  private changesLegacyFinancialSettings(
    data: BranchSettingsDto,
    current: {
      gstNumber: string | null;
      country: string;
      taxRegime: string;
      taxMode: string;
      taxLabel: string | null;
      taxId: string | null;
    },
  ) {
    const fields = [
      'gstNumber',
      'country',
      'taxRegime',
      'taxMode',
      'taxLabel',
      'taxId',
    ] as const;
    return fields.some(
      (field) => data[field] !== undefined && data[field] !== current[field],
    );
  }

  async listTerminals(branchId: string) {
    return this.prisma.posTerminal.findMany({ where: { branchId }, include: { defaultCashDrawer: { select: { id: true, name: true, isActive: true } } }, orderBy: { displayName: 'asc' } });
  }

  private async assertDrawer(branchId: string, drawerId: string | null | undefined) {
    if (!drawerId) return;
    const drawer = await this.prisma.cashDrawer.findFirst({ where: { id: drawerId, branchId } });
    if (!drawer) throw new BadRequestException('Default cash drawer must belong to this branch');
  }

  async createTerminal(branchId: string, userId: string, dto: PosTerminalDto) {
    await this.assertDrawer(branchId, dto.defaultCashDrawerId);
    const terminal = await this.prisma.posTerminal.create({ data: { branchId, identifier: dto.identifier, displayName: dto.displayName, defaultCashDrawerId: dto.defaultCashDrawerId, isActive: dto.isActive ?? true } });
    await this.audit.record({ userId, action: 'settings.terminal_created', entity: 'PosTerminal', entityId: terminal.id, metadata: { branchId, identifier: terminal.identifier } });
    return terminal;
  }

  async updateTerminal(branchId: string, id: string, userId: string, dto: UpdatePosTerminalDto) {
    const terminal = await this.prisma.posTerminal.findFirst({ where: { id, branchId } });
    if (!terminal) throw new NotFoundException('POS terminal not found');
    await this.assertDrawer(branchId, dto.defaultCashDrawerId);
    const updated = await this.prisma.posTerminal.update({ where: { id }, data: dto });
    await this.audit.record({ userId, action: 'settings.terminal_updated', entity: 'PosTerminal', entityId: id, metadata: { branchId, changes: dto } });
    return updated;
  }

  private credentialHash(credential: string) { return createHash('sha256').update(credential).digest('hex'); }
  async createEnrollment(branchId: string, terminalId: string, userId: string, dto: { workstationLabel?: string }) {
    const terminal = await this.prisma.posTerminal.findFirst({ where: { id: terminalId, branchId, isActive: true } });
    if (!terminal) throw new NotFoundException('Active POS terminal not found');
    const credential = randomBytes(32).toString('base64url');
    const enrollment = await this.prisma.posTerminalEnrollment.create({ data: { terminalId, branchId, credentialHash: this.credentialHash(credential), workstationLabel: dto.workstationLabel } });
    await this.audit.record({ userId, action: 'settings.terminal_enrolled', entity: 'PosTerminalEnrollment', entityId: enrollment.id, metadata: { branchId, terminalId, workstationLabel: dto.workstationLabel } });
    return { id: enrollment.id, credential, issuedAt: enrollment.issuedAt };
  }
  async listEnrollments(branchId: string, terminalId: string) {
    return this.prisma.posTerminalEnrollment.findMany({ where: { branchId, terminalId }, select: { id: true, workstationLabel: true, issuedAt: true, revokedAt: true, lastUsedAt: true }, orderBy: { issuedAt: 'desc' } });
  }
  async revokeEnrollment(branchId: string, id: string, userId: string) {
    const enrollment = await this.prisma.posTerminalEnrollment.findFirst({ where: { id, branchId } });
    if (!enrollment) throw new NotFoundException('Terminal enrollment not found');
    if (enrollment.revokedAt) return { id, revokedAt: enrollment.revokedAt };
    const updated = await this.prisma.posTerminalEnrollment.update({ where: { id }, data: { revokedAt: new Date() } });
    await this.audit.record({ userId, action: 'settings.terminal_enrollment_revoked', entity: 'PosTerminalEnrollment', entityId: id, metadata: { branchId } });
    return { id, revokedAt: updated.revokedAt };
  }
  async resolveEnrollment(user: SessionUser, dto: { credential: string }) {
    const enrollment = await this.prisma.posTerminalEnrollment.findUnique({ where: { credentialHash: this.credentialHash(dto.credential) }, include: { terminal: { include: { defaultCashDrawer: { select: { id: true, name: true, isActive: true } } } } } });
    if (!enrollment || enrollment.revokedAt || !enrollment.terminal.isActive) throw new NotFoundException('Terminal enrollment not available');
    const assignment = await this.prisma.userBranch.findUnique({ where: { userId_branchId: { userId: user.id, branchId: enrollment.branchId } } });
    if (!assignment) throw new NotFoundException('Terminal enrollment not available');
    await this.prisma.posTerminalEnrollment.update({ where: { id: enrollment.id }, data: { lastUsedAt: new Date() } });
    return { id: enrollment.terminal.id, identifier: enrollment.terminal.identifier, displayName: enrollment.terminal.displayName, branchId: enrollment.branchId, defaultCashDrawer: enrollment.terminal.defaultCashDrawer };
  }
  async activateTerminalSession(user: SessionUser, dto: { credential: string }) {
    const resolved = await this.resolveEnrollment(user, dto);
    const enrollment = await this.prisma.posTerminalEnrollment.findUniqueOrThrow({ where: { credentialHash: this.credentialHash(dto.credential) } });
    const token = randomBytes(32).toString('base64url');
    await this.prisma.posTerminalSession.create({ data: { enrollmentId: enrollment.id, tokenHash: this.credentialHash(token), expiresAt: new Date(Date.now() + 8 * 60 * 60 * 1000) } });
    void resolved;
    return token;
  }
  async resolveTerminalSession(user: SessionUser, token: string | undefined) {
    if (!token) throw new NotFoundException('Workstation session not available');
    const session = await this.prisma.posTerminalSession.findUnique({
      where: { tokenHash: this.credentialHash(token) },
      include: {
        enrollment: {
          include: {
            terminal: { include: { defaultCashDrawer: { select: { id: true, name: true, isActive: true } } } },
          },
        },
      },
    });
    if (!session || session.revokedAt || session.expiresAt <= new Date() || session.enrollment.revokedAt || !session.enrollment.terminal.isActive) throw new NotFoundException('Workstation session not available');
    const assignment = await this.prisma.userBranch.findUnique({ where: { userId_branchId: { userId: user.id, branchId: session.enrollment.branchId } } });
    if (!assignment) throw new NotFoundException('Workstation session not available');
    await this.prisma.posTerminalSession.update({ where: { id: session.id }, data: { lastUsedAt: new Date() } });
    const terminal = session.enrollment.terminal;
    return { status: 'ACTIVE', terminal: { id: terminal.id, identifier: terminal.identifier, displayName: terminal.displayName, branchId: terminal.branchId, defaultCashDrawer: terminal.defaultCashDrawer } };
  }
  async resolveTerminalSessionInTransaction(user: Pick<SessionUser, 'id'>, token: string | undefined, tx: Prisma.TransactionClient) {
    if (!token) throw new NotFoundException('Workstation session not available');
    const hash = this.credentialHash(token);
    const sessions = await tx.$queryRaw<{ id: string; enrollmentId: string }[]>(Prisma.sql`SELECT "id", "enrollmentId" FROM "pos_terminal_sessions" WHERE "tokenHash" = ${hash} FOR UPDATE`);
    if (!sessions.length) throw new NotFoundException('Workstation session not available');
    const sessionBeforeLock = await tx.posTerminalSession.findUniqueOrThrow({ where: { id: sessions[0].id }, select: { enrollmentId: true } });
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "pos_terminal_enrollments" WHERE "id" = ${sessionBeforeLock.enrollmentId} FOR UPDATE`);
    const enrollmentBeforeLock = await tx.posTerminalEnrollment.findUniqueOrThrow({ where: { id: sessionBeforeLock.enrollmentId }, select: { terminalId: true } });
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "pos_terminals" WHERE "id" = ${enrollmentBeforeLock.terminalId} FOR UPDATE`);
    const session = await tx.posTerminalSession.findUniqueOrThrow({
      where: { id: sessions[0].id },
      include: {
        enrollment: {
          include: {
            terminal: { include: { defaultCashDrawer: { select: { id: true, name: true, isActive: true } } } },
          },
        },
      },
    });
    if (session.revokedAt || session.expiresAt <= new Date() || session.enrollment.revokedAt || !session.enrollment.terminal.isActive) throw new NotFoundException('Workstation session not available');
    const assignment = await tx.userBranch.findUnique({ where: { userId_branchId: { userId: user.id, branchId: session.enrollment.branchId } } });
    if (!assignment) throw new NotFoundException('Workstation session not available');
    await tx.posTerminalSession.update({ where: { id: session.id }, data: { lastUsedAt: new Date() } });
    const terminal = session.enrollment.terminal;
    return { status: 'ACTIVE' as const, terminal: { id: terminal.id, identifier: terminal.identifier, displayName: terminal.displayName, branchId: terminal.branchId, defaultCashDrawer: terminal.defaultCashDrawer } };
  }
  async deactivateTerminalSession(user: SessionUser, token: string | undefined) {
    if (!token) return;
    const session = await this.prisma.posTerminalSession.findUnique({ where: { tokenHash: this.credentialHash(token) }, include: { enrollment: true } });
    if (!session || session.enrollment.branchId === '') return;
    const assignment = await this.prisma.userBranch.findUnique({ where: { userId_branchId: { userId: user.id, branchId: session.enrollment.branchId } } });
    if (!assignment) return;
    await this.prisma.posTerminalSession.updateMany({ where: { id: session.id, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  /**
   * Kiosk URL credential. 'enable' keeps an existing token (idempotent),
   * 'rotate' replaces it (the old URL stops working immediately — use when a
   * kiosk is lost or the link leaked), 'disable' removes it entirely.
   */
  async setKioskToken(
    branchId: string,
    userId: string,
    action: 'enable' | 'rotate' | 'disable',
  ) {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { kioskToken: true },
    });
    if (!branch) throw new NotFoundException('Branch not found');
    const kioskToken =
      action === 'disable'
        ? null
        : action === 'enable' && branch.kioskToken
          ? branch.kioskToken
          : randomBytes(16).toString('hex');
    await this.prisma.branch.update({
      where: { id: branchId },
      data: { kioskToken },
    });
    await this.audit.record({
      userId,
      action: `settings.kiosk_${action}`,
      entity: 'Branch',
      entityId: branchId,
      // Never log the token itself.
      metadata: { enabled: kioskToken !== null },
    });
    return { kioskToken };
  }
}
