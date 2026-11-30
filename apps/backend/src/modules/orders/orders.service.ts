import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  canTransitionKot,
  KOT_STARTED_STATUSES,
  type BillPreviewDto,
  type CartItemDto,
  type CheckoutDto,
  type CreateOrderDto,
  type RefundDto,
  type SessionUser,
  type UpdateOrderDto,
  type UpdateOrderItemDto,
} from '@nodedr-restaurant/types';
import { AuditService } from '../../audit/audit.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { GiftCardsService } from '../gift-cards/gift-cards.service';
import { InventoryService } from '../inventory/inventory.service';
import { MarketingService } from '../marketing/marketing.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import { resolveProfile } from './escpos/encoder';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import {
  computeOrderTotals,
  priceLine,
  round2,
  toEffectiveInclusiveUnitPrice,
} from './pricing';
import {
  computeBill,
  assertManualDiscountAllowed,
  discountPercentOf,
  manualDiscountEntry,
  settlePayments,
  type Bill,
} from './settlement';
import type { TaxMode } from '@nodedr-restaurant/types';
import { ReferralsService } from '../referrals/referrals.service';
import { VerifactuService } from '../verifactu/verifactu.service';
import { buildOrderFinancialProfileSnapshot } from '../tax-profiles/tax-profile.snapshot';
import { calculateAdjustedFinancials } from './adjusted-financials';
import { FiscalDocumentsService } from './fiscal-documents.service';
import { CashShiftsService } from '../cash-shifts/cash-shifts.service';
import { SettingsService } from '../settings/settings.service';
import { assertUpiEligible } from '../../common/financial/upi';
import { lockBranchRestaurantFinancialState } from '../../common/financial/restaurant-coordination';
import {
  resolveExistingOrderFinancialContext,
  resolveNewOrderFinancialContext,
} from '../../common/financial/financial-context';

const KOT_FORWARD_STATUSES = [
  'ACCEPTED',
  'PREPARING',
  'READY',
  'SERVED',
] as const;

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly giftCards: GiftCardsService,
    private readonly inventory: InventoryService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly marketing: MarketingService,
    private readonly webhooks: WebhooksService,
    private readonly verifactu: VerifactuService,
    private readonly referrals: ReferralsService,
    private readonly fiscalDocuments: FiscalDocumentsService,
    private readonly cashShifts: CashShiftsService,
    private readonly settingsService: SettingsService,
  ) {}

  async listOpen(branchId: string, tableId?: string) {
    return this.prisma.order.findMany({
      where: { branchId, status: 'OPEN', ...(tableId ? { tableId } : {}) },
      include: { table: true, items: true, customer: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getOrder(branchId: string, id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id, branchId },
      include: {
        table: true,
        customer: true,
        items: { include: { modifiers: true, menuItem: true } },
        kots: { include: { items: true, station: true } },
        payments: true,
        financialContext: true,
        branch: { include: { restaurant: true } },
      },
    });
    if (!order) throw new NotFoundException('Order not found');
    const { branch, ...orderResponse } = order;
    const orderBranch = { ...branch };
    Reflect.deleteProperty(orderBranch, 'financialProfileRevision');
    return { ...orderResponse, branch: orderBranch };
  }

  async printerProfile(branchId: string) {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: {
        printerPaperWidthMm: true,
        printerCodepage: true,
        printerColumns: true,
      },
    });
    return resolveProfile({
      paperWidthMm: branch?.printerPaperWidthMm,
      codepage: branch?.printerCodepage,
      columns: branch?.printerColumns,
    });
  }

  async getReceiptData(branchId: string, id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id, branchId },
      include: {
        table: true,
        customer: true,
        items: { include: { modifiers: true } },
        payments: true,
        financialContext: true,
        branch: { include: { restaurant: true } },
      },
    });
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  // Customer-facing channels (website / QR / integration) must never accept
  // an item from a category the owner switched off under "Show on website" —
  // hiding it from the menu listing alone would still let someone order it
  // with a known item id.
  private async assertOrderableOnWebsite(
    branchId: string,
    menuItemIds: string[],
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const hidden = await db.menuItem.findMany({
      where: {
        id: { in: menuItemIds },
        branchId,
        category: { showOnWebsite: false },
      },
      select: { name: true },
    });
    if (hidden.length > 0) {
      throw new BadRequestException(
        `${hidden.map((h) => `"${h.name}"`).join(', ')} is not available for online ordering`,
      );
    }
  }

  private async getBranchTaxMode(branchId: string): Promise<TaxMode> {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { taxMode: true },
    });
    // Falls back to INCLUSIVE (the schema default, and the only mode that
    // existed before multi-region tax) if the branch somehow can't be
    // found here — createOrder/addItems already 404 earlier when the
    // branch itself is invalid, so this is just belt-and-suspenders.
    return branch?.taxMode ?? 'INCLUSIVE';
  }

  private async resolveActiveTaxProfile(
    tx: Prisma.TransactionClient,
    branchId: string,
  ) {
    await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "branches" WHERE "id" = ${branchId} FOR UPDATE
    `;
    return tx.branchTaxProfileVersion.findFirst({
      where: { branchId, retiredAt: null },
      orderBy: { version: 'desc' },
    });
  }

  private async coordinateBranch(
    tx: Prisma.TransactionClient,
    branchId: string,
  ) {
    await lockBranchRestaurantFinancialState(tx, branchId);
  }

  /**
   * Serializes every mutation of one order across POS terminals and NestJS
   * processes. Callers reload their required relations through `tx` after
   * this returns; values read before the lock are not authoritative.
   */
  private async lockOrder(
    tx: Prisma.TransactionClient,
    branchId: string,
    orderId: string,
  ) {
    const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT "id"
      FROM "orders"
      WHERE "id" = ${orderId} AND "branchId" = ${branchId}
      FOR UPDATE
    `);
    if (rows.length === 0) throw new NotFoundException('Order not found');
  }

  /**
   * Table rows are locked only after their owning order rows. Keeping that
   * sequence prevents table moves/releases from inverting checkout's
   * order-to-table lock order.
   */
  private async lockTables(
    tx: Prisma.TransactionClient,
    tableIds: Array<string | null | undefined>,
  ) {
    for (const tableId of [...new Set(tableIds.filter(Boolean))].sort()) {
      await tx.$queryRaw(Prisma.sql`
        SELECT "id" FROM "tables" WHERE "id" = ${tableId} FOR UPDATE
      `);
    }
  }

  async createOrder(
    branchId: string,
    userId: string,
    dto: CreateOrderDto,
    options: {
      channel?: 'STAFF' | 'ONLINE';
      requireAcceptance?: boolean;
      clientRequestId?: string;
      integrationKeyId?: string;
      clientRequestHash?: string;
      externalSource?: string;
      externalOrderId?: string;
      externalCustomerRef?: string;
      /** Refuse the order when its item total is below this (website / API orders). */
      minOrderAmount?: number;
      /** Read the restaurant's online minimum under currency coordination. */
      useRestaurantMinimum?: boolean;
    } = {},
  ) {
    const channel = options.channel ?? 'STAFF';
    // Online orders wait for a staff member to accept them unless this
    // branch is set to auto-confirm (Settings > Online orders).
    let acceptance: 'NOT_REQUIRED' | 'PENDING' | 'ACCEPTED' = 'NOT_REQUIRED';
    if (options.requireAcceptance) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: branchId },
        select: { autoConfirmOrders: true },
      });
      acceptance = branch?.autoConfirmOrders ? 'ACCEPTED' : 'PENDING';
    }
    const menuItemIds = [...new Set(dto.items.map((i) => i.menuItemId))];
    if (channel === 'ONLINE')
      await this.assertOrderableOnWebsite(branchId, menuItemIds);
    const menuItems = await this.prisma.menuItem.findMany({
      where: { id: { in: menuItemIds }, branchId },
    });
    if (menuItems.length !== menuItemIds.length) {
      throw new BadRequestException(
        'One or more menu items are invalid for this branch',
      );
    }

    const modifierIds = [...new Set(dto.items.flatMap((i) => i.modifierIds))];
    const modifiers = await this.prisma.modifier.findMany({
      where: { id: { in: modifierIds } },
    });
    if (modifiers.length !== modifierIds.length) {
      throw new BadRequestException('One or more modifiers are invalid');
    }
    await this.validateModifierSelections(
      branchId,
      dto.items,
      channel === 'ONLINE',
    );

    // A client-supplied tableId/customerId that belongs to a different
    // branch/restaurant must never be trusted directly: without this check,
    // the order below would create a real FK link to another tenant's
    // table (and flip its status to OCCUPIED) or customer, and this
    // branch's own staff could then read that other tenant's table/customer
    // details back out via getOrder()/getReceiptData()'s `include`.
    if (dto.tableId) {
      const table = await this.prisma.table.findFirst({
        where: { id: dto.tableId, floor: { branchId } },
        select: { id: true },
      });
      if (!table) {
        throw new BadRequestException('Table is invalid for this branch');
      }
    }
    if (dto.customerId) {
      const customer = await this.prisma.customer.findFirst({
        where: { id: dto.customerId, branchId },
        select: { id: true },
      });
      if (!customer) {
        throw new BadRequestException('Customer is invalid for this branch');
      }
    }

    let scheduledFor: Date | undefined;
    if (dto.scheduledFor) {
      scheduledFor = new Date(dto.scheduledFor);
      if (scheduledFor.getTime() < Date.now() + 10 * 60_000) {
        throw new BadRequestException(
          'Scheduled time must be at least 10 minutes from now',
        );
      }
    }

    const order = await this.prisma.$transaction(async (tx) => {
      await this.coordinateBranch(tx, branchId);
      if (channel === 'ONLINE') {
        await this.assertOrderableOnWebsite(branchId, menuItemIds, tx);
      }
      const lockedItems = await tx.menuItem.findMany({
        where: { id: { in: menuItemIds }, branchId },
      });
      if (lockedItems.length !== menuItemIds.length) {
        throw new BadRequestException(
          'One or more menu items are invalid for this branch',
        );
      }
      const lockedModifiers = await tx.modifier.findMany({
        where: { id: { in: modifierIds } },
      });
      if (lockedModifiers.length !== modifierIds.length) {
        throw new BadRequestException('One or more modifiers are invalid');
      }
      await this.validateModifierSelections(
        branchId,
        dto.items,
        channel === 'ONLINE',
        tx,
      );
      if (
        dto.tableId &&
        !(await tx.table.findFirst({
          where: { id: dto.tableId, floor: { branchId } },
          select: { id: true },
        }))
      ) {
        throw new BadRequestException('Table is invalid for this branch');
      }
      if (
        dto.customerId &&
        !(await tx.customer.findFirst({
          where: { id: dto.customerId, branchId },
          select: { id: true },
        }))
      ) {
        throw new BadRequestException('Customer is invalid for this branch');
      }
      // An active profile is optional for legacy branches. Once configured,
      // the branch lock makes profile selection, pricing and context capture
      // atomic. Do not move pricing ahead of this lock.
      const activeTaxProfile = await this.resolveActiveTaxProfile(tx, branchId);
      const branch = await tx.branch.findUniqueOrThrow({
        where: { id: branchId },
        select: {
          country: true,
          taxRegime: true,
          taxMode: true,
          taxId: true,
          gstNumber: true,
          restaurant: {
            select: {
              currency: true,
              timezone: true,
              onlineMinOrderAmount: true,
            },
          },
        },
      });
      const financialResolution = resolveNewOrderFinancialContext({
        activeProfile: activeTaxProfile,
        legacyBranch: {
          country: branch.country,
          currency: branch.restaurant.currency,
          // Existing legacy formatting uses this country-derived locale.
          locale: `en-${branch.country}`,
          timezone: branch.restaurant.timezone,
          taxRegime: branch.taxRegime,
          taxMode: branch.taxMode,
          taxId: branch.taxId,
          gstNumber: branch.gstNumber,
        },
      });
      if (financialResolution.status === 'INVALID') {
        throw new BadRequestException(financialResolution.reason);
      }
      const { context: financialContext } = financialResolution;
      const lineInputs = dto.items.map((cartItem) =>
        this.buildLine(
          cartItem,
          new Map(lockedItems.map((m) => [m.id, m])),
          new Map(lockedModifiers.map((m) => [m.id, m])),
          financialContext.taxMode,
          channel !== 'ONLINE',
        ),
      );
      const totals = computeOrderTotals(lineInputs.map((line) => line.priced));
      const minOrderAmount = options.useRestaurantMinimum
        ? Number(branch.restaurant.onlineMinOrderAmount)
        : options.minOrderAmount;
      if (minOrderAmount && totals.subtotal < minOrderAmount) {
        const minimum = this.formatResolvedMoney(
          financialContext,
          minOrderAmount,
        );
        const actual = this.formatResolvedMoney(
          financialContext,
          totals.subtotal,
        );
        throw new BadRequestException(
          `Minimum order for online ordering is ${minimum}. Your items come to ${actual}.`,
        );
      }

      // Delivery: the pincode must fall in one of this branch's active zones
      // and the item total must clear the zone's minimum. The zone's fee/ETA
      // are snapshotted onto the order.
      let delivery: Pick<
        Prisma.OrderUncheckedCreateInput,
        | 'deliveryZoneId'
        | 'deliveryFee'
        | 'deliveryAddress'
        | 'deliveryPincode'
        | 'deliveryPhone'
        | 'deliveryStatus'
        | 'deliveryEtaAt'
      > | null = null;
      if (dto.type === 'DELIVERY') {
        // Zone rules only apply once a branch has defined zones. Until then
        // delivery orders behave as before (no fee, address may travel in the
        // notes), so existing website integrations keep working.
        const hasZones =
          (await tx.deliveryZone.count({
            where: { branchId, isActive: true },
          })) > 0;
        if (hasZones && !dto.delivery) {
          throw new BadRequestException(
            'Delivery orders need an address, pincode and phone',
          );
        }
        delivery = {
          deliveryStatus: 'UNASSIGNED',
          deliveryAddress: dto.delivery?.address,
          deliveryPincode: dto.delivery?.pincode,
          deliveryPhone: dto.delivery?.phone,
        };
        if (hasZones && dto.delivery) {
          const zone = await tx.deliveryZone.findFirst({
            where: {
              branchId,
              isActive: true,
              pincodes: { has: dto.delivery.pincode },
            },
          });
          if (!zone) {
            throw new BadRequestException(
              'Sorry, we do not deliver to that pincode',
            );
          }
          if (totals.subtotal < Number(zone.minOrderAmount)) {
            const minimum = this.formatResolvedMoney(
              financialContext,
              Number(zone.minOrderAmount),
            );
            throw new BadRequestException(
              `Minimum order for ${zone.name} is ${minimum}`,
            );
          }
          delivery.deliveryZoneId = zone.id;
          delivery.deliveryFee = zone.fee;
          delivery.deliveryEtaAt = new Date(
            Date.now() + zone.etaMinutes * 60_000,
          );
        }
      }
      const orderNumber = await this.nextOrderNumber(tx, branchId);
      const created = await tx.order.create({
        data: {
          branchId,
          orderNumber,
          type: dto.type,
          channel,
          acceptance,
          tableId: dto.tableId,
          guestCount: dto.guestCount,
          customerId: dto.customerId,
          guestName: dto.guestName,
          notes: dto.notes,
          clientRequestId: options.clientRequestId,
          integrationKeyId: options.integrationKeyId,
          clientRequestHash: options.clientRequestHash,
          externalSource: options.externalSource,
          externalOrderId: options.externalOrderId,
          externalCustomerRef: options.externalCustomerRef,
          createdById: userId,
          subtotal: totals.subtotal,
          taxAmount: totals.taxAmount,
          discountAmount: 0,
          totalAmount: totals.subtotal,
          scheduledFor,
          ...(delivery
            ? {
                deliveryZoneId: delivery.deliveryZoneId,
                deliveryFee: delivery.deliveryFee,
                deliveryAddress: delivery.deliveryAddress,
                deliveryPincode: delivery.deliveryPincode,
                deliveryPhone: delivery.deliveryPhone,
                deliveryStatus: delivery.deliveryStatus,
                deliveryEtaAt: delivery.deliveryEtaAt,
              }
            : {}),
          items: {
            create: lineInputs.map((line) => ({
              menuItem: { connect: { id: line.menuItem.id } },
              nameSnapshot: line.menuItem.name,
              unitPriceSnapshot: line.menuItem.price,
              taxRateSnapshot: line.menuItem.taxRatePercent,
              quantity: line.cartItem.quantity,
              lineTotal: line.priced.lineTotal,
              kitchenNote: line.cartItem.kitchenNote,
              modifiers: {
                create: line.selectedModifiers.map((m) => ({
                  modifier: { connect: { id: m.id } },
                  nameSnapshot: m.name,
                  priceAdjSnapshot: m.priceAdjustment,
                })),
              },
            })),
          },
        },
        include: { items: true },
      });

      if (financialResolution.source === 'ACTIVE_PROFILE') {
        if (!activeTaxProfile) {
          throw new BadRequestException(
            'Active financial profile is unavailable',
          );
        }
        await tx.orderFinancialContext.create({
          data: {
            orderId: created.id,
            taxProfileVersionId: activeTaxProfile.id,
            currency: financialContext.currency,
            locale: financialContext.locale,
            timezone: financialContext.timezone,
            // The resolver validated that this selected profile's regime is
            // the authority used for pricing; preserve its enum value here.
            taxRegime: activeTaxProfile.taxRegime,
            taxMode: financialContext.taxMode,
            profileSnapshot:
              buildOrderFinancialProfileSnapshot(activeTaxProfile),
          },
        });
      }

      if (dto.tableId) {
        await tx.table.update({
          where: { id: dto.tableId },
          data: { status: 'OCCUPIED', statusSince: new Date() },
        });
      }

      // A pending online order must not reach the kitchen until accepted
      // (acceptOrder() generates the tickets then).
      // A scheduled order also waits: releaseDueScheduledOrders() sends it to
      // the kitchen shortly before its time.
      if (acceptance !== 'PENDING' && !this.isDeferred(scheduledFor)) {
        await this.generateKots(tx, created.id, branchId, created.items);
      }

      return created;
    });

    // `acceptance` rides along so a kitchen screen can sound the alert for an
    // order that is waiting on a yes/no (it has no ticket to announce yet).
    this.realtime.emitToBranch(branchId, 'order.created', {
      id: order.id,
      acceptance,
    });

    const full = await this.getOrder(branchId, order.id);

    // "New order" is targeted by permission, not a hardcoded role — any
    // custom role holding kds.manage (the same key that gates the KDS
    // screens themselves, see packages/types/src/permissions.ts) gets it,
    // so a renamed/custom kitchen role never silently stops receiving
    // orders. Best-effort: a notification failure must never fail order
    // creation, which has already committed by this point — log and move on.
    try {
      const who = full.guestName ?? full.customer?.name ?? undefined;
      if (acceptance === 'PENDING') {
        // Needs a decision: goes to anyone who can accept/cancel orders.
        await this.notifications.notifyByPermission(branchId, 'orders.accept', {
          type: 'order.pending',
          title: 'New online order — accept?',
          body: `Order ${full.orderNumber} (${full.type.replace('_', ' ')})${who ? ` — ${who}` : ''} · ${this.formatOrderMoney(full)}`,
          entity: 'Order',
          entityId: full.id,
        });
      } else {
        await this.notifications.notifyByPermission(branchId, 'kds.manage', {
          type: 'order.new',
          title: channel === 'ONLINE' ? 'New online order' : 'New order',
          body: full.table
            ? `Order ${full.orderNumber} — Table ${full.table.number}`
            : `Order ${full.orderNumber} (${full.type})`,
          entity: 'Order',
          entityId: full.id,
        });
      }
    } catch (err) {
      this.logger.warn(
        `Failed to send new-order notification for order ${full.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    void this.webhooks.emitForBranch(branchId, 'order.created', {
      orderId: full.id,
      orderNumber: full.orderNumber,
      type: full.type,
      channel: full.channel,
      total: Number(full.totalAmount),
      deliveryAddress: full.deliveryAddress,
      deliveryPhone: full.deliveryPhone,
      scheduledFor: full.scheduledFor,
    });

    return full;
  }

  private formatOrderMoney(order: {
    totalAmount: { toString(): string };
    financialContext: { currency: string; locale: string } | null;
    branch: { country: string; restaurant: { currency: string } };
  }) {
    const context = order.financialContext ?? {
      currency: order.branch.restaurant.currency,
      locale: `en-${order.branch.country}`,
    };
    return new Intl.NumberFormat(context.locale, {
      style: 'currency',
      currency: context.currency,
    }).format(Number(order.totalAmount));
  }

  private async formatBranchMoney(branchId: string, amount: number) {
    const branch = await this.prisma.branch.findUniqueOrThrow({
      where: { id: branchId },
      include: {
        restaurant: { select: { currency: true } },
        taxProfileVersions: {
          where: { retiredAt: null },
          orderBy: { version: 'desc' },
          take: 1,
        },
      },
    });
    const profile = branch.taxProfileVersions[0];
    return new Intl.NumberFormat(profile?.locale ?? `en-${branch.country}`, {
      style: 'currency',
      currency: profile?.currency ?? branch.restaurant.currency,
    }).format(amount);
  }

  private formatResolvedMoney(
    context: { currency: string; locale: string },
    amount: number,
  ) {
    return new Intl.NumberFormat(context.locale, {
      style: 'currency',
      currency: context.currency,
    }).format(amount);
  }

  async addItems(
    branchId: string,
    orderId: string,
    items: CartItemDto[],
    options: { enforceModifierLimits?: boolean; websiteOnly?: boolean } = {},
  ) {
    await this.validateModifierSelections(
      branchId,
      items,
      options.enforceModifierLimits ?? false,
    );

    const menuItemIds = [...new Set(items.map((i) => i.menuItemId))];
    if (options.websiteOnly)
      await this.assertOrderableOnWebsite(branchId, menuItemIds);
    const menuItems = await this.prisma.menuItem.findMany({
      where: { id: { in: menuItemIds }, branchId },
    });
    if (menuItems.length !== menuItemIds.length) {
      throw new BadRequestException(
        'One or more menu items are invalid for this branch',
      );
    }
    const modifierIds = [...new Set(items.flatMap((i) => i.modifierIds))];
    const modifiers = await this.prisma.modifier.findMany({
      where: { id: { in: modifierIds } },
    });
    if (modifiers.length !== modifierIds.length) {
      throw new BadRequestException('One or more modifiers are invalid');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.coordinateBranch(tx, branchId);
      if (options.websiteOnly) {
        await this.assertOrderableOnWebsite(branchId, menuItemIds, tx);
      }
      const lockedItems = await tx.menuItem.findMany({
        where: { id: { in: menuItemIds }, branchId },
      });
      if (lockedItems.length !== menuItemIds.length) {
        throw new BadRequestException(
          'One or more menu items are invalid for this branch',
        );
      }
      const lockedModifiers = await tx.modifier.findMany({
        where: { id: { in: modifierIds } },
      });
      if (lockedModifiers.length !== modifierIds.length) {
        throw new BadRequestException('One or more modifiers are invalid');
      }
      await this.validateModifierSelections(
        branchId,
        items,
        options.enforceModifierLimits ?? false,
        tx,
      );
      await this.lockOrder(tx, branchId, orderId);
      const order = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        include: {
          payments: { select: { id: true } },
          financialContext: true,
          branch: {
            select: {
              country: true,
              taxRegime: true,
              taxMode: true,
              taxId: true,
              gstNumber: true,
              restaurant: { select: { currency: true, timezone: true } },
            },
          },
        },
      });
      this.assertNoPayments(order);
      if (order.status !== 'OPEN') {
        throw new BadRequestException('Order is not open — cannot add items');
      }

      const financialResolution = resolveExistingOrderFinancialContext({
        financialContext: order.financialContext,
        legacyBranch: {
          country: order.branch.country,
          currency: order.branch.restaurant.currency,
          // Matches the existing legacy locale fallback used elsewhere.
          locale: `en-${order.branch.country}`,
          timezone: order.branch.restaurant.timezone,
          taxRegime: order.branch.taxRegime,
          taxMode: order.branch.taxMode,
          taxId: order.branch.taxId,
          gstNumber: order.branch.gstNumber,
        },
      });
      if (financialResolution.status === 'INVALID') {
        throw new BadRequestException(financialResolution.reason);
      }
      const menuItemById = new Map(
        lockedItems.map((menuItem) => [menuItem.id, menuItem]),
      );
      const lineInputs = items.map((cartItem) =>
        this.buildLine(
          cartItem,
          menuItemById,
          new Map(lockedModifiers.map((m) => [m.id, m])),
          financialResolution.context.taxMode,
          !options.websiteOnly && !options.enforceModifierLimits,
        ),
      );

      const newItems = await Promise.all(
        lineInputs.map((line) =>
          tx.orderItem.create({
            data: {
              orderId,
              menuItemId: line.menuItem.id,
              nameSnapshot: line.menuItem.name,
              unitPriceSnapshot: line.menuItem.price,
              taxRateSnapshot: line.menuItem.taxRatePercent,
              quantity: line.cartItem.quantity,
              lineTotal: line.priced.lineTotal,
              kitchenNote: line.cartItem.kitchenNote,
              modifiers: {
                create: line.selectedModifiers.map((m) => ({
                  modifier: { connect: { id: m.id } },
                  nameSnapshot: m.name,
                  priceAdjSnapshot: m.priceAdjustment,
                })),
              },
            },
          }),
        ),
      );

      await this.recomputeTotals(tx, orderId);

      await this.generateKots(tx, orderId, branchId, newItems);

      return order;
    });

    this.realtime.emitToBranch(branchId, 'order.updated', { id: orderId });
    return this.getOrder(branchId, updated.id);
  }

  // Realistic floor rule: once the kitchen has actually started cooking (or
  // finished) any ticket, the order can no longer be cancelled from the
  // floor — food already in progress must be voided/wasted through
  // inventory instead, not silently disappeared. Cancelling is only safe
  // while every KOT is still NEW/ACCEPTED (queued, not yet fired).
  // Dashboard Orders page. `tab` picks the lifecycle bucket; `channel`/`type`
  // are the Online/Offline and Takeaway/Delivery/Dine-in classifiers.
  async listForManagement(
    branchId: string,
    filters: {
      tab?: 'pending' | 'active' | 'history';
      channel?: 'STAFF' | 'ONLINE';
      type?: string;
    },
  ) {
    const tab = filters.tab ?? 'active';
    const statusWhere: Prisma.OrderWhereInput =
      tab === 'pending'
        ? { status: 'OPEN', acceptance: 'PENDING' }
        : tab === 'active'
          ? {
              status: { in: ['OPEN', 'BILLED'] },
              acceptance: { not: 'PENDING' },
            }
          : {
              OR: [
                { status: { in: ['PAID', 'CANCELLED'] } },
                { acceptance: 'REJECTED' },
              ],
              createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) },
            };
    return this.prisma.order.findMany({
      where: {
        branchId,
        ...statusWhere,
        ...(filters.channel ? { channel: filters.channel } : {}),
        ...(filters.type ? { type: filters.type as never } : {}),
      },
      include: {
        table: true,
        customer: true,
        items: true,
        financialContext: { select: { currency: true, locale: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async acceptOrder(branchId: string, orderId: string, userId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, branchId },
      include: { items: true },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (order.status !== 'OPEN' || order.acceptance !== 'PENDING') {
      throw new ConflictException(
        order.acceptance === 'ACCEPTED'
          ? 'This order was already accepted'
          : order.acceptance === 'REJECTED' || order.status === 'CANCELLED'
            ? 'This order was already declined or cancelled'
            : 'This order is not waiting for acceptance',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      // Compare-and-set: two staff tapping Accept at once (or a double tap)
      await this.coordinateBranch(tx, branchId);
      // must not both pass, or the kitchen would get the tickets twice.
      const flipped = await tx.order.updateMany({
        where: { id: orderId, branchId, status: 'OPEN', acceptance: 'PENDING' },
        data: {
          acceptance: 'ACCEPTED',
          acceptedAt: new Date(),
          acceptedById: userId,
        },
      });
      if (flipped.count === 0) {
        throw new ConflictException(
          'This order was just accepted or declined by someone else',
        );
      }
      if (!this.isDeferred(order.scheduledFor ?? undefined)) {
        await this.generateKots(tx, orderId, branchId, order.items);
      }
    });
    this.realtime.emitToBranch(branchId, 'order.updated', {
      id: orderId,
      acceptance: 'ACCEPTED',
    });
    this.realtime.emitToBranch(branchId, 'kot.updated', { orderId });
    await this.audit.record({
      userId,
      action: 'order.accepted',
      entity: 'Order',
      entityId: orderId,
      metadata: { orderNumber: order.orderNumber, type: order.type },
    });
    try {
      await this.notifications.notifyByPermission(branchId, 'kds.manage', {
        type: 'order.new',
        title: 'New online order',
        body: `Order ${order.orderNumber} (${order.type.replace('_', ' ')})`,
        entity: 'Order',
        entityId: orderId,
      });
    } catch (err) {
      this.logger.warn(
        `Failed to notify kitchen of accepted order ${orderId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return this.getOrder(branchId, orderId);
  }

  // Declining an incoming order. The order is kept (acceptance REJECTED,
  // status CANCELLED, source ONLINE_DECLINED) with who declined it and why;
  // nothing is deleted.
  async rejectOrder(
    branchId: string,
    orderId: string,
    userId: string,
    reason: string,
  ) {
    return this.withdrawOrder(branchId, orderId, userId, {
      reason,
      source: 'ONLINE_DECLINED',
      declineIncoming: true,
    });
  }

  // Permanently removes finished (PAID / CANCELLED) orders. Admin-only twice
  // over — the orders.delete permission AND an OWNER/ADMINISTRATOR role — and
  // the caller must re-enter their own password. Each removed order leaves an
  // audit row carrying a snapshot so the sale can still be reconstructed.
  async deleteFinishedOrders(
    branchId: string,
    actor: SessionUser,
    orderIds: string[],
    password: string,
  ) {
    if (!['OWNER', 'ADMINISTRATOR'].includes(actor.roleName)) {
      throw new ForbiddenException('Only an admin can delete transactions');
    }
    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
      select: { passwordHash: true },
    });
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new ForbiddenException('Incorrect admin password');
    }

    const ids = [...new Set(orderIds)];
    const orders = await this.prisma.order.findMany({
      where: { id: { in: ids }, branchId },
      include: { items: true, payments: true },
    });
    if (orders.length !== ids.length) {
      throw new NotFoundException('Some selected transactions no longer exist');
    }
    const live = orders.filter(
      (o) => !['PAID', 'CANCELLED'].includes(o.status),
    );
    if (live.length > 0) {
      throw new BadRequestException(
        `Only finished transactions can be deleted — ${live
          .map((o) => `#${o.orderNumber}`)
          .join(', ')} still in progress`,
      );
    }

    const invoiced = await this.verifactu.ordersWithRecords(ids);
    if (invoiced.length > 0) {
      throw new BadRequestException(
        'Sales with a VERI*FACTU invoice cannot be deleted - the fiscal log must keep them. Refund the sale instead.',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await this.coordinateBranch(tx, branchId);
      const currentOrders = await tx.order.findMany({
        where: { id: { in: ids }, branchId },
        include: { items: true, payments: true },
      });
      if (currentOrders.length !== ids.length) {
        throw new NotFoundException(
          'Some selected transactions no longer exist',
        );
      }
      if (
        currentOrders.some(
          (order) => !['PAID', 'CANCELLED'].includes(order.status),
        )
      ) {
        throw new BadRequestException(
          'Only finished transactions can be deleted',
        );
      }
      const fiscalRecords = await tx.verifactuRecord.findMany({
        where: { orderId: { in: ids } },
        select: { orderId: true },
      });
      if (fiscalRecords.length > 0) {
        throw new BadRequestException(
          'Sales with a VERI*FACTU invoice cannot be deleted - the fiscal log must keep them. Refund the sale instead.',
        );
      }
      await tx.auditLog.createMany({
        data: currentOrders.map((o) => ({
          userId: actor.id,
          action: 'order.deleted',
          entity: 'Order',
          entityId: o.id,
          metadata: {
            orderNumber: o.orderNumber,
            status: o.status,
            type: o.type,
            totalAmount: o.totalAmount.toString(),
            createdAt: o.createdAt.toISOString(),
            items: o.items.map((i) => `${i.quantity}x ${i.nameSnapshot}`),
            payments: o.payments.map((p) => ({
              method: p.method,
              amount: p.amount.toString(),
            })),
          },
        })),
      });
      await tx.order.deleteMany({ where: { id: { in: ids }, branchId } });
    });
    this.realtime.emitToBranch(branchId, 'order.deleted', { orderIds: ids });
    return { deleted: ids.length };
  }

  // Frees a table only when nothing else is still open on it. Two bills can
  // share a table (a second round opened separately, a QR order), so "this
  // order is done" must not blank the table out from under the other one.
  private async releaseTableIfIdle(
    tx: Prisma.TransactionClient,
    tableId: string | null,
    exceptOrderId: string,
  ) {
    if (!tableId) return;

    // Table release is a shared terminal-order transition: two separate
    // bills on the same table can settle (or settle/cancel) at once. Locking
    // the table row serializes the following OPEN-order count and status
    // update across every backend process and PostgreSQL connection. The lock
    // remains held until the surrounding transaction commits or rolls back.
    // This must be a database lock; an in-process mutex would not protect LAN
    // terminals or multiple NestJS instances.
    await tx.$queryRaw(Prisma.sql`
      SELECT "id"
      FROM "tables"
      WHERE "id" = ${tableId}
      FOR UPDATE
    `);

    const stillOpen = await tx.order.count({
      where: { tableId, status: 'OPEN', id: { not: exceptOrderId } },
    });
    if (stillOpen === 0) {
      await tx.table.update({
        where: { id: tableId },
        data: { status: 'AVAILABLE', statusSince: new Date() },
      });
    }
  }

  async printerTarget(branchId: string) {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: {
        printerConnection: true,
        printerHost: true,
        printerPort: true,
      },
    });
    return (
      branch ?? {
        printerConnection: 'USB',
        printerHost: null,
        printerPort: 9100,
      }
    );
  }

  // Cancels an unpaid order. Rules (unchanged): only OPEN orders, and not
  // once the kitchen has started cooking. An OPEN order has taken no payment
  // and no stock (stock leaves at checkout), so there is nothing to reverse;
  // paid orders go through refund() instead. The status flip is conditional on
  // OPEN, so a checkout racing this call can never end up both PAID and
  // CANCELLED.
  async cancelOrder(
    branchId: string,
    orderId: string,
    userId: string,
    reason?: string,
    options: { source?: 'STAFF' | 'CUSTOMER'; confirmStarted?: boolean } = {},
  ) {
    return this.withdrawOrder(branchId, orderId, userId, {
      reason,
      source: options.source ?? 'STAFF',
      confirmStarted: options.confirmStarted,
    });
  }

  // The one path that takes an order off the floor, whoever asked for it:
  // staff, the guest, the kitchen refusing the only ticket, or a declined
  // online order. The record always stays (status CANCELLED + source + reason
  // + who/when + audit row); money and stock are untouched because neither
  // has moved before payment.
  private async withdrawOrder(
    branchId: string,
    orderId: string,
    userId: string,
    options: {
      reason?: string;
      source: 'STAFF' | 'CUSTOMER' | 'KITCHEN_REJECTED' | 'ONLINE_DECLINED';
      confirmStarted?: boolean;
      declineIncoming?: boolean;
    },
  ) {
    const reason = options.reason?.trim() || undefined;
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, branchId },
      include: { kots: true, payments: true },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (options.declineIncoming) {
      if (order.status !== 'OPEN' || order.acceptance !== 'PENDING') {
        throw new ConflictException(
          'This order is not waiting for acceptance - it may already have been accepted or declined',
        );
      }
    } else if (order.status !== 'OPEN') {
      throw new BadRequestException(
        order.status === 'PAID'
          ? 'This bill is already paid - use Refund to reverse it'
          : 'Only an open order can be cancelled',
      );
    }
    if (order.payments.length > 0) {
      throw new BadRequestException(
        'This order already has a payment - refund it instead of cancelling',
      );
    }
    const statuses = order.kots.map((k) => k.status);
    if (statuses.includes('SERVED')) {
      throw new BadRequestException(
        'Part of this order was already served - remove the items that were not served instead of cancelling it',
      );
    }
    const alreadyStarted = statuses.some((st) =>
      (KOT_STARTED_STATUSES as readonly string[]).includes(st),
    );
    if (alreadyStarted && !options.confirmStarted) {
      throw new ConflictException({
        statusCode: 409,
        code: 'KITCHEN_STARTED',
        message:
          'The kitchen has already started this order. Confirm to cancel it anyway - the food in progress will be wasted.',
      });
    }
    const pastNew = statuses.some((st) => st !== 'NEW' && st !== 'CANCELLED');
    if (!reason && (pastNew || options.declineIncoming)) {
      throw new BadRequestException('A reason is required');
    }

    await this.prisma.$transaction(async (tx) => {
      await this.coordinateBranch(tx, branchId);
      await this.lockOrder(tx, branchId, orderId);
      const currentOrder = await tx.order.findFirst({
        where: { id: orderId, branchId },
        include: { kots: true, payments: true },
      });
      if (!currentOrder) throw new NotFoundException('Order not found');
      if (
        currentOrder.status !== 'OPEN' ||
        (options.declineIncoming && currentOrder.acceptance !== 'PENDING')
      ) {
        throw new ConflictException(
          'This order was just paid or changed - refresh and check it',
        );
      }
      if (currentOrder.payments.length > 0) {
        throw new BadRequestException(
          'This order already has a payment - refund it instead of cancelling',
        );
      }
      const currentStatuses = currentOrder.kots.map((kot) => kot.status);
      if (currentStatuses.includes('SERVED')) {
        throw new BadRequestException(
          'Part of this order was already served - remove the items that were not served instead of cancelling it',
        );
      }
      if (
        currentStatuses.some((status) =>
          (KOT_STARTED_STATUSES as readonly string[]).includes(status),
        ) &&
        !options.confirmStarted
      ) {
        throw new ConflictException({
          statusCode: 409,
          code: 'KITCHEN_STARTED',
          message:
            'The kitchen has already started this order. Confirm to cancel it anyway - the food in progress will be wasted.',
        });
      }
      if (
        !reason &&
        (options.declineIncoming ||
          currentStatuses.some(
            (status) => status !== 'NEW' && status !== 'CANCELLED',
          ))
      ) {
        throw new BadRequestException('A reason is required');
      }
      const flipped = await tx.order.updateMany({
        where: {
          id: orderId,
          status: 'OPEN',
          ...(options.declineIncoming ? { acceptance: 'PENDING' } : {}),
        },
        data: {
          status: 'CANCELLED',
          cancelReason: reason ?? null,
          cancelledAt: new Date(),
          cancelledById: userId,
          cancelSource: options.source,
          ...(options.declineIncoming ? { acceptance: 'REJECTED' } : {}),
        },
      });
      if (flipped.count === 0) {
        throw new ConflictException(
          'This order was just paid or changed - refresh and check it',
        );
      }
      await tx.kot.updateMany({
        where: {
          orderId,
          status: { notIn: ['SERVED', 'CANCELLED', 'REJECTED'] },
        },
        data: { status: 'CANCELLED' },
      });
      await tx.kotItem.updateMany({
        where: {
          kot: { orderId },
          status: { notIn: ['SERVED', 'CANCELLED'] },
        },
        data: { status: 'CANCELLED' },
      });
      await this.releaseTableIfIdle(tx, currentOrder.tableId, orderId);
    });

    this.emitOrderWithdrawn(branchId, orderId, order.tableId);

    await this.audit.record({
      userId,
      action: options.declineIncoming ? 'order.declined' : 'order.cancelled',
      entity: 'Order',
      entityId: orderId,
      metadata: {
        orderNumber: order.orderNumber,
        tableId: order.tableId,
        type: order.type,
        source: options.source,
        reason: reason ?? null,
        kitchenStarted: alreadyStarted,
        ticketStatuses: statuses,
        total: order.totalAmount.toString(),
      },
    });
    void this.webhooks.emitForBranch(branchId, 'order.cancelled', {
      orderId,
      orderNumber: order.orderNumber,
      type: order.type,
    });

    return this.getOrder(branchId, orderId);
  }

  private emitOrderWithdrawn(
    branchId: string,
    orderId: string,
    tableId: string | null,
  ) {
    this.realtime.emitToBranch(branchId, 'order.updated', {
      id: orderId,
      status: 'CANCELLED',
    });
    this.realtime.emitToBranch(branchId, 'kot.updated', { orderId });
    if (tableId) {
      this.realtime.emitToBranch(branchId, 'table.updated', { id: tableId });
    }
  }

  private async recomputeTotals(tx: Prisma.TransactionClient, orderId: string) {
    const items = await tx.orderItem.findMany({ where: { orderId } });
    const totals = computeOrderTotals(
      items.map((item) =>
        priceLine({
          quantity: item.quantity,
          unitPriceInclusive: Number(item.lineTotal) / item.quantity,
          taxRatePercent: Number(item.taxRateSnapshot),
        }),
      ),
    );
    await tx.order.update({
      where: { id: orderId },
      data: {
        subtotal: totals.subtotal,
        taxAmount: totals.taxAmount,
        totalAmount: totals.subtotal,
      },
    });
  }

  private async editableOrder(branchId: string, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, branchId },
      include: { items: true, payments: { select: { id: true } } },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (order.status !== 'OPEN') {
      throw new BadRequestException(
        order.status === 'PAID'
          ? 'This bill is paid and cannot be edited - use Refund to correct it'
          : 'Only an open bill can be edited',
      );
    }
    this.assertNoPayments(order);
    return order;
  }

  // Once a part-payment is on a bill its figures are fixed (see resolveBill),
  // so lines can no longer be added, changed or removed under it.
  private assertNoPayments(order: { payments: unknown[] }) {
    if (order.payments.length > 0) {
      throw new ConflictException(
        'A payment has already been taken on this bill - settle the balance, or refund, before changing the items',
      );
    }
  }

  // Header corrections on an open bill. Moving to another table keeps the
  // order (and its tickets) intact and fixes both tables' status together.
  async updateOrder(
    branchId: string,
    orderId: string,
    userId: string,
    dto: UpdateOrderDto,
  ) {
    if (dto.customerId) {
      const customer = await this.prisma.customer.findFirst({
        where: { id: dto.customerId, branchId },
        select: { id: true },
      });
      if (!customer) throw new BadRequestException('Customer not found');
    }

    const { order, moving } = await this.prisma.$transaction(async (tx) => {
      await this.coordinateBranch(tx, branchId);
      await this.lockOrder(tx, branchId, orderId);
      if (dto.customerId) {
        const customer = await tx.customer.findFirst({
          where: { id: dto.customerId, branchId },
          select: { id: true },
        });
        if (!customer) throw new BadRequestException('Customer not found');
      }
      const order = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        include: { payments: { select: { id: true } } },
      });
      if (order.status !== 'OPEN') {
        throw new BadRequestException(
          order.status === 'PAID'
            ? 'This bill is paid and cannot be edited - use Refund to correct it'
            : 'Only an open bill can be edited',
        );
      }
      this.assertNoPayments(order);

      const moving = Boolean(dto.tableId && dto.tableId !== order.tableId);
      if (moving) {
        if (order.type !== 'DINE_IN') {
          throw new BadRequestException('Only dine-in bills have a table');
        }
        await this.lockTables(tx, [order.tableId, dto.tableId]);
        const target = await tx.table.findFirst({
          where: { id: dto.tableId, floor: { branchId } },
        });
        if (!target) throw new BadRequestException('Table not found');
        if (target.status === 'OUT_OF_SERVICE') {
          throw new BadRequestException('That table is out of service');
        }
        const occupant = await tx.order.findFirst({
          where: { tableId: target.id, status: 'OPEN', id: { not: orderId } },
          select: { orderNumber: true },
        });
        if (occupant) {
          throw new ConflictException(
            `That table already has open bill #${occupant.orderNumber} - merge the bills instead`,
          );
        }
      }

      await tx.order.update({
        where: { id: orderId },
        data: {
          ...(moving ? { tableId: dto.tableId } : {}),
          ...(dto.guestName !== undefined ? { guestName: dto.guestName } : {}),
          ...(dto.guestCount !== undefined
            ? { guestCount: dto.guestCount }
            : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          ...(dto.customerId !== undefined
            ? { customerId: dto.customerId }
            : {}),
        },
      });
      if (moving) {
        await tx.table.update({
          where: { id: dto.tableId },
          data: { status: 'OCCUPIED', statusSince: new Date() },
        });
        await this.releaseTableIfIdle(tx, order.tableId, orderId);
      }
      return { order, moving };
    });

    this.realtime.emitToBranch(branchId, 'order.updated', { id: orderId });
    this.realtime.emitToBranch(branchId, 'kot.updated', { orderId });
    if (moving) {
      for (const id of [order.tableId, dto.tableId]) {
        if (id) this.realtime.emitToBranch(branchId, 'table.updated', { id });
      }
    }
    await this.audit.record({
      userId,
      action: moving ? 'order.table_changed' : 'order.edited',
      entity: 'Order',
      entityId: orderId,
      metadata: {
        orderNumber: order.orderNumber,
        changes: dto as unknown as Prisma.InputJsonValue,
        fromTableId: order.tableId,
      },
    });
    return this.getOrder(branchId, orderId);
  }

  // The kitchen must not lose track of food it is already making, so a line
  // can only be lowered/removed while its ticket is still queued.
  private async assertLineNotStarted(
    tx: Prisma.TransactionClient,
    itemId: string,
  ) {
    const started = await tx.kotItem.findFirst({
      where: {
        orderItemId: itemId,
        OR: [
          { status: { in: ['PREPARING', 'READY', 'SERVED'] } },
          { kot: { status: { in: ['PREPARING', 'READY', 'SERVED'] } } },
        ],
      },
    });
    if (started) {
      throw new ConflictException(
        'The kitchen has already started this item - it can no longer be changed here',
      );
    }
  }

  async updateOrderItem(
    branchId: string,
    orderId: string,
    itemId: string,
    userId: string,
    dto: UpdateOrderItemDto,
  ) {
    const { order, item, unchanged } = await this.prisma.$transaction(
      async (tx) => {
        await this.coordinateBranch(tx, branchId);
        await this.lockOrder(tx, branchId, orderId);
        const order = await tx.order.findUniqueOrThrow({
          where: { id: orderId },
          include: { items: true, payments: { select: { id: true } } },
        });
        if (order.status !== 'OPEN') {
          throw new BadRequestException(
            order.status === 'PAID'
              ? 'This bill is paid and cannot be edited - use Refund to correct it'
              : 'Only an open bill can be edited',
          );
        }
        this.assertNoPayments(order);
        const item = order.items.find((candidate) => candidate.id === itemId);
        if (!item) throw new NotFoundException('Item not found on this bill');
        if (dto.quantity > item.quantity) {
          throw new BadRequestException(
            'To order more, add the item again so the kitchen gets a new ticket',
          );
        }
        if (dto.quantity === item.quantity)
          return { order, item, unchanged: true };

        await this.assertLineNotStarted(tx, itemId);
        const unit = Number(item.lineTotal) / item.quantity;
        await tx.orderItem.update({
          where: { id: itemId },
          data: {
            quantity: dto.quantity,
            lineTotal: round2(unit * dto.quantity),
          },
        });
        await this.recomputeTotals(tx, orderId);
        return { order, item, unchanged: false };
      },
    );

    if (unchanged) return this.getOrder(branchId, orderId);

    this.realtime.emitToBranch(branchId, 'order.updated', { id: orderId });
    this.realtime.emitToBranch(branchId, 'kot.updated', { orderId });
    await this.audit.record({
      userId,
      action: 'order.item_changed',
      entity: 'Order',
      entityId: orderId,
      metadata: {
        orderNumber: order.orderNumber,
        item: item.nameSnapshot,
        from: item.quantity,
        to: dto.quantity,
        reason: dto.reason ?? null,
      },
    });
    return this.getOrder(branchId, orderId);
  }

  async removeOrderItem(
    branchId: string,
    orderId: string,
    itemId: string,
    userId: string,
    reason: string,
  ) {
    const { order, item } = await this.prisma.$transaction(async (tx) => {
      await this.coordinateBranch(tx, branchId);
      await this.lockOrder(tx, branchId, orderId);
      const order = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        include: { items: true, payments: { select: { id: true } } },
      });
      if (order.status !== 'OPEN') {
        throw new BadRequestException(
          order.status === 'PAID'
            ? 'This bill is paid and cannot be edited - use Refund to correct it'
            : 'Only an open bill can be edited',
        );
      }
      this.assertNoPayments(order);
      const item = order.items.find((candidate) => candidate.id === itemId);
      if (!item) throw new NotFoundException('Item not found on this bill');
      if (order.items.length === 1) {
        throw new BadRequestException(
          'This is the only item - cancel the order instead',
        );
      }

      await this.assertLineNotStarted(tx, itemId);
      await tx.orderItem.delete({ where: { id: itemId } });
      // A ticket left with nothing on it is cancelled, not left dangling.
      const empty = await tx.kot.findMany({
        where: { orderId, items: { none: {} }, status: { not: 'CANCELLED' } },
        select: { id: true },
      });
      if (empty.length > 0) {
        await tx.kot.updateMany({
          where: { id: { in: empty.map((k) => k.id) } },
          data: { status: 'CANCELLED' },
        });
      }
      await this.recomputeTotals(tx, orderId);
      return { order, item };
    });

    this.realtime.emitToBranch(branchId, 'order.updated', { id: orderId });
    this.realtime.emitToBranch(branchId, 'kot.updated', { orderId });
    await this.audit.record({
      userId,
      action: 'order.item_removed',
      entity: 'Order',
      entityId: orderId,
      metadata: {
        orderNumber: order.orderNumber,
        item: item.nameSnapshot,
        quantity: item.quantity,
        lineTotal: item.lineTotal.toString(),
        reason,
      },
    });
    return this.getOrder(branchId, orderId);
  }

  async previewDiscount(
    branchId: string,
    orderId: string,
    couponCode?: string,
  ) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, branchId, status: 'OPEN' },
      include: { items: true },
    });
    if (!order) throw new NotFoundException('Open order not found');
    const subtotal = round2(
      order.items.reduce((sum, i) => sum + Number(i.lineTotal), 0),
    );
    const d = await this.marketing.resolveCheckoutDiscount(
      branchId,
      subtotal,
      couponCode,
    );
    return {
      amount: d.amount,
      couponCode: d.couponCode ?? null,
      promotionName: d.promotionName ?? null,
    };
  }

  // Everything that decides what a bill comes to, from the order as it stands
  // plus what the cashier entered. Once a payment has been taken the figures
  // are locked to what was stored then (a later round of payments must settle
  // the same bill), and further adjustments are refused rather than ignored.
  private async resolveBill(
    branchId: string,
    order: Prisma.OrderGetPayload<{
      include: { items: true; payments: true; customer: true };
    }>,
    adj: BillPreviewDto,
    customerId: string | null,
    tx?: Prisma.TransactionClient,
  ) {
    const paid = round2(
      order.payments.reduce((sum, p) => sum + Number(p.amount), 0),
    );
    const locked = order.payments.length > 0;
    const asked =
      (adj.discountPercent ?? 0) > 0 ||
      (adj.discountFlat ?? 0) > 0 ||
      (adj.tipAmount ?? 0) > 0 ||
      (adj.loyaltyPointsToRedeem ?? 0) > 0 ||
      !!adj.couponCode;

    if (locked) {
      if (asked) {
        throw new BadRequestException(
          'Discount, tip and loyalty points are locked once a payment has been taken on this bill',
        );
      }
      const bill: Bill = {
        subtotal: Number(order.subtotal),
        discountAmount: Number(order.discountAmount),
        discountPercent: discountPercentOf(
          Number(order.subtotal),
          Number(order.discountAmount),
        ),
        taxAmount: Number(order.taxAmount),
        loyaltyDiscountAmount: Number(order.loyaltyDiscountAmount),
        tipAmount: Number(order.tipAmount),
        deliveryFee: Number(order.deliveryFee),
        totalDue: Number(order.totalAmount),
      };
      return {
        bill,
        locked,
        paid,
        auto: { amount: 0 } as {
          amount: number;
          couponId?: string;
          couponCode?: string | null;
          promotionName?: string | null;
        },
        pointsToRedeem: order.loyaltyPointsRedeemed,
      };
    }

    const branch = await (tx ?? this.prisma).branch.findUniqueOrThrow({
      where: { id: branchId },
      include: { restaurant: true },
    });
    const lines = order.items.map((item) =>
      priceLine({
        quantity: item.quantity,
        unitPriceInclusive: Number(item.lineTotal) / item.quantity,
        taxRatePercent: Number(item.taxRateSnapshot),
      }),
    );
    // Coupon / happy-hour discount, worked out on the bill's own subtotal and
    // added to any manual discount. A bad coupon code throws here, before
    // anything is charged.
    const auto = await this.marketing.resolveCheckoutDiscount(
      branchId,
      round2(lines.reduce((sum, l) => sum + l.lineTotal, 0)),
      adj.couponCode,
      undefined,
      tx,
    );
    // Points a guest asked to use when ordering online apply here unless staff
    // choose otherwise; they are capped at the balance so an out-of-date
    // request can never block taking payment.
    const pointsToRedeem =
      adj.loyaltyPointsToRedeem ??
      Math.min(order.requestedRedeemPoints, order.customer?.loyaltyPoints ?? 0);
    if (pointsToRedeem > 0 && !customerId) {
      throw new BadRequestException(
        'Cannot redeem loyalty points without a customer on the order',
      );
    }
    const bill = computeBill({
      lines,
      discountPercent: adj.discountPercent,
      discountFlat: adj.discountFlat,
      autoDiscount: auto.amount,
      loyaltyDiscountRequested:
        pointsToRedeem * Number(branch.restaurant.loyaltyPointValue),
      tip: adj.tipAmount,
      deliveryFee: Number(order.deliveryFee),
    });
    return { bill, locked, paid, auto, pointsToRedeem };
  }

  // The figures a bill would settle at right now - what the Print Bill button
  // and the payment summary show. Read-only: nothing is saved, no status
  // changes, so it can be run any number of times.
  async previewBill(branchId: string, orderId: string, adj: BillPreviewDto) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, branchId },
      include: { items: true, payments: true, customer: true },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (order.status === 'CANCELLED') {
      throw new BadRequestException('This order was cancelled');
    }
    if (order.status === 'PAID') {
      const total = Number(order.totalAmount);
      return {
        locked: true,
        status: order.status,
        subtotal: Number(order.subtotal),
        discountAmount: Number(order.discountAmount),
        discountPercent: discountPercentOf(
          Number(order.subtotal),
          Number(order.discountAmount),
        ),
        discountType: order.discountType,
        discountValue: order.discountValue ? Number(order.discountValue) : null,
        couponCode: order.couponCode,
        promotionName: order.promotionName,
        taxAmount: Number(order.taxAmount),
        loyaltyPointsRedeemed: order.loyaltyPointsRedeemed,
        loyaltyDiscountAmount: Number(order.loyaltyDiscountAmount),
        tipAmount: Number(order.tipAmount),
        deliveryFee: Number(order.deliveryFee),
        totalDue: total,
        amountPaid: total,
        balanceDue: 0,
      };
    }
    const customerId = order.customerId;
    const { bill, locked, paid, auto, pointsToRedeem } = await this.resolveBill(
      branchId,
      order,
      adj,
      customerId,
    );
    const entry = locked
      ? order.discountType
        ? {
            type: order.discountType,
            value: Number(order.discountValue ?? 0),
          }
        : null
      : manualDiscountEntry(adj.discountPercent ?? 0, adj.discountFlat ?? 0);
    return {
      locked,
      status: order.status,
      ...bill,
      discountType: entry?.type ?? null,
      discountValue: entry?.value ?? null,
      couponCode: locked ? order.couponCode : (auto.couponCode ?? null),
      promotionName: locked
        ? order.promotionName
        : (auto.promotionName ?? null),
      loyaltyPointsRedeemed:
        bill.loyaltyDiscountAmount > 0 ? pointsToRedeem : 0,
      amountPaid: paid,
      balanceDue: Math.max(round2(bill.totalDue - paid), 0),
    };
  }

  // Receipt data plus the numbers to print for it. A paid order prints what
  // was stored; an open one prints the bill as previewed, marked provisional,
  // so the paper always matches what Complete Payment will charge.
  async getBillForPrint(
    branchId: string,
    orderId: string,
    adj: BillPreviewDto,
  ) {
    const [order, view] = await Promise.all([
      this.getReceiptData(branchId, orderId),
      this.previewBill(branchId, orderId, adj),
    ]);
    const open = order.status !== 'PAID';
    return {
      order,
      overrides: {
        subtotal: view.subtotal,
        discountAmount: view.discountAmount,
        discountPercent: view.discountPercent,
        taxAmount: view.taxAmount,
        tipAmount: view.tipAmount,
        loyaltyPointsRedeemed: view.loyaltyPointsRedeemed,
        loyaltyDiscountAmount: view.loyaltyDiscountAmount,
        totalAmount: view.totalDue,
        amountPaid: view.amountPaid,
        balanceDue: view.balanceDue,
        isProvisional: open,
      },
    };
  }

  async recordBillPrinted(branchId: string, orderId: string, userId: string) {
    await this.audit.record({
      userId,
      action: 'order.bill_printed',
      entity: 'Order',
      entityId: orderId,
      metadata: { branchId },
    });
  }

  async checkout(
    branchId: string,
    orderId: string,
    userId: string,
    dto: CheckoutDto,
    mayExceedDiscountCap = false,
    terminalSessionToken?: string,
  ) {
    const paymentPayloadHash = createHash('sha256')
      .update(
        JSON.stringify({
          orderId,
          branchId,
          payments: dto.payments.map((payment) => ({
            method: payment.method,
            amount: payment.amount,
            tendered: payment.tendered ?? null,
            reference: payment.reference ?? null,
          })),
          allowPartial: !!dto.allowPartial,
          giftCardCode: dto.giftCardCode ?? null,
          loyaltyPointsToRedeem: dto.loyaltyPointsToRedeem ?? 0,
        }),
      )
      .digest('hex');
    const entry = manualDiscountEntry(
      dto.discountPercent ?? 0,
      dto.discountFlat ?? 0,
    );

    let stockSkipped: { menuItemId: string; name: string; reason: string }[] =
      [];
    let settlement!: ReturnType<typeof settlePayments>;
    let bill!: Bill;
    let paid = 0;
    let replayed = false;
    let settledTableId: string | null = null;
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.coordinateBranch(tx, branchId);
        const branch = await tx.branch.findUniqueOrThrow({
          where: { id: branchId },
          include: { restaurant: true },
        });
        const loyaltyEarnPerCurrency = branch.restaurant.loyaltyEarnPerCurrency;
        await this.lockOrder(tx, branchId, orderId);
        if (dto.payments.some((payment) => payment.method === 'UPI')) {
          await assertUpiEligible(tx, branchId);
        }
        if (dto.payments.some((payment) => payment.method === 'CASH')) {
          const terminal =
            await this.settingsService.resolveTerminalSessionInTransaction(
              { id: userId },
              terminalSessionToken,
              tx,
            );
          if (terminal.terminal.branchId !== branchId)
            throw new ForbiddenException(
              'This workstation terminal is assigned to another branch',
            );
          if (!dto.cashDrawerId)
            dto = {
              ...dto,
              cashDrawerId: terminal.terminal.defaultCashDrawer?.id,
            };
          if (!dto.cashDrawerId)
            throw new BadRequestException(
              'This workstation has no default cash drawer; select an active branch drawer',
            );
        }
        const order = await tx.order.findUniqueOrThrow({
          where: { id: orderId },
          include: {
            items: true,
            customer: true,
            payments: true,
            financialContext: true,
            adjustments: { where: { status: 'ACTIVE', type: 'DISCOUNT' } },
          },
        });
        if (dto.requestId) {
          const replay = order.payments.find(
            (payment) => payment.clientRequestId === dto.requestId,
          );
          if (replay) {
            if (
              !replay.payloadHash ||
              replay.payloadHash !== paymentPayloadHash
            )
              throw new ConflictException(
                'This payment request ID was already used for a different payment',
              );
            replayed = true;
            return;
          }
        }
        if (order.status !== 'OPEN') {
          throw new BadRequestException('Order is not open for checkout');
        }
        if (order.acceptance === 'PENDING') {
          throw new ConflictException(
            'This order has not been accepted yet - accept it before taking payment',
          );
        }

        let effectiveCustomerId = order.customerId;
        if (!effectiveCustomerId && dto.customerId) {
          const customer = await tx.customer.findFirst({
            where: { id: dto.customerId, branchId },
          });
          if (!customer) throw new BadRequestException('Customer not found');
          effectiveCustomerId = customer.id;
        }

        const resolved = await this.resolveBill(
          branchId,
          order,
          dto,
          effectiveCustomerId,
          tx,
        );
        bill = resolved.bill;
        if (order.adjustments.length > 0) {
          if (
            (dto.discountPercent ?? 0) > 0 ||
            (dto.discountFlat ?? 0) > 0 ||
            !!dto.couponCode
          ) {
            throw new BadRequestException(
              'Transient discounts cannot be combined with persisted adjustments',
            );
          }
          if (!order.financialContext) {
            throw new ConflictException(
              'Persisted discounts require an order financial context',
            );
          }
          const financials = calculateAdjustedFinancials({
            taxMode: order.financialContext.taxMode,
            currency: order.financialContext.currency,
            financialContextId: order.financialContext.id,
            lines: order.items.map((item) => ({
              orderItemId: item.id,
              lineTotal: item.lineTotal.toFixed(2),
              taxRateBasisPoints: Math.round(
                Number(item.taxRateSnapshot) * 100,
              ),
            })),
            snapshots: order.adjustments.map(
              (adjustment) => adjustment.allocationSnapshot as never,
            ),
          });
          bill = {
            ...bill,
            subtotal: financials.originalGrossMinor / 100,
            discountAmount: financials.discountMinor / 100,
            taxAmount: financials.taxMinor / 100,
            totalDue:
              financials.payableMinor / 100 +
              bill.tipAmount +
              bill.deliveryFee -
              bill.loyaltyDiscountAmount,
          };
        }
        const { locked, auto, pointsToRedeem } = resolved;
        paid = resolved.paid;
        const balance = round2(bill.totalDue - paid);
        if (!locked) {
          assertManualDiscountAllowed({
            subtotal: bill.subtotal,
            discountPercent: dto.discountPercent,
            discountFlat: dto.discountFlat,
            maxPercent: Number(branch.restaurant.maxManualDiscountPercent),
            requireReason: branch.restaurant.requireDiscountReason,
            reason: dto.discountReason,
            mayExceedCap: mayExceedDiscountCap,
          });
        }

        let actualPointsRedeemed = order.loyaltyPointsRedeemed;
        let loyaltyDiscountAmount = Number(order.loyaltyDiscountAmount);

        if (!locked) {
          loyaltyDiscountAmount = 0;
          actualPointsRedeemed = 0;
          if (auto.couponId) {
            await this.marketing.redeemCoupon(tx, auto.couponId);
          }
          if (pointsToRedeem > 0 && effectiveCustomerId) {
            const customer = await tx.customer.findUniqueOrThrow({
              where: { id: effectiveCustomerId },
            });
            if (customer.loyaltyPoints < pointsToRedeem) {
              throw new BadRequestException(
                `Customer only has ${customer.loyaltyPoints} loyalty points available`,
              );
            }
            actualPointsRedeemed = pointsToRedeem;
            loyaltyDiscountAmount = bill.loyaltyDiscountAmount;
            // Guarded atomic decrement, not a read-then-write `set`: two
            // concurrent checkouts redeeming points for the same customer
            // could otherwise both read the same stale balance and one
            // redemption would be silently lost. The `loyaltyPoints: { gte }`
            // guard only lets the update through if the balance is still
            // sufficient at update time.
            const redeemResult = await tx.customer.updateMany({
              where: {
                id: effectiveCustomerId,
                loyaltyPoints: { gte: pointsToRedeem },
              },
              data: { loyaltyPoints: { decrement: pointsToRedeem } },
            });
            if (redeemResult.count === 0) {
              throw new BadRequestException(
                'Customer loyalty balance changed — please retry checkout',
              );
            }
            await this.referrals.recordOrderPoints(tx, {
              branchId,
              customerId: effectiveCustomerId,
              orderId,
              earned: 0,
              redeemed: pointsToRedeem,
            });
          }
        }

        const manualTotal = round2(
          dto.payments.reduce((sum, p) => sum + p.amount, 0),
        );
        let giftCardApplied = 0;
        if (dto.giftCardCode) {
          const remainingAfterManual = round2(balance - manualTotal);
          if (remainingAfterManual > 0) {
            const result = await this.giftCards.debit(
              tx,
              branchId,
              dto.giftCardCode,
              remainingAfterManual,
            );
            giftCardApplied = result.amountApplied;
            await tx.giftCardRedemption.create({
              data: {
                giftCardId: result.giftCardId,
                orderId,
                amount: giftCardApplied,
              },
            });
          }
        }

        settlement = settlePayments({
          balance,
          payments: dto.payments,
          giftCardApplied,
          allowPartial: dto.allowPartial,
        });

        const cashShiftId = settlement.payments.some(
          (payment) => payment.method === 'CASH',
        )
          ? await this.cashShifts.requireActiveForCashPayment(
              tx,
              branchId,
              dto.cashDrawerId,
            )
          : null;

        const paymentRows = settlement.payments.map((p, i) => ({
          method: p.method as never,
          amount: p.amount,
          tendered: p.tendered,
          changeGiven: p.changeGiven,
          reference: p.reference,
          createdById: userId,
          clientRequestId: i === 0 ? (dto.requestId ?? null) : null,
          payloadHash: i === 0 && dto.requestId ? paymentPayloadHash : null,
          cashShiftId: p.method === 'CASH' ? cashShiftId : null,
        }));
        if (giftCardApplied > 0) {
          paymentRows.push({
            method: 'GIFT_CARD' as never,
            amount: giftCardApplied,
            tendered: null,
            changeGiven: null,
            reference: dto.giftCardCode,
            createdById: userId,
            clientRequestId:
              paymentRows.length === 0 ? (dto.requestId ?? null) : null,
            payloadHash:
              paymentRows.length === 0 && dto.requestId
                ? paymentPayloadHash
                : null,
            cashShiftId: null,
          });
        }

        // The bill's figures are fixed by the first payment, whether or not
        // it settles the bill.
        const lockedFigures = locked
          ? {}
          : {
              ...(effectiveCustomerId && !order.customerId
                ? { customerId: effectiveCustomerId }
                : {}),
              discountAmount: bill.discountAmount,
              discountType: entry?.type ?? null,
              discountValue: entry?.value ?? null,
              discountReason: entry
                ? (dto.discountReason?.trim() ?? null)
                : null,
              taxAmount: bill.taxAmount,
              couponCode: auto.couponCode ?? null,
              promotionName: auto.promotionName ?? null,
              loyaltyPointsRedeemed: actualPointsRedeemed,
              loyaltyDiscountAmount,
              tipAmount: bill.tipAmount,
              totalAmount: bill.totalDue,
            };

        if (!settlement.fullyPaid) {
          await tx.order.update({
            where: { id: orderId, status: 'OPEN' },
            data: { ...lockedFigures, payments: { create: paymentRows } },
          });
          return;
        }

        // Stock moves exactly once, in this same transaction as the
        // OPEN->PAID update below (a losing concurrent checkout rolls its
        // deduction back). Shortages never block the sale; unmapped tracked
        // items are reported after commit instead of being skipped silently.
        const deduction = await this.inventory.deductForOrder(
          tx,
          branchId,
          userId,
          orderId,
          order.items.map((item) => ({
            menuItemId: item.menuItemId,
            quantity: item.quantity,
          })),
        );
        stockSkipped = deduction.skipped;

        settledTableId = order.tableId;
        await this.releaseTableIfIdle(tx, order.tableId, orderId);

        // Loyalty earn on net spend (excluding tip), only once the sale is
        // actually paid — an atomic increment (race-free by construction, no
        // read-then-write window) rather than a computed `set`.
        if (effectiveCustomerId) {
          const netSpend = round2(
            bill.subtotal - bill.discountAmount - loyaltyDiscountAmount,
          );
          const pointsEarned = Math.floor(netSpend / loyaltyEarnPerCurrency);
          if (pointsEarned > 0) {
            await tx.customer.update({
              where: { id: effectiveCustomerId },
              data: { loyaltyPoints: { increment: pointsEarned } },
            });
            await this.referrals.recordOrderPoints(tx, {
              branchId,
              customerId: effectiveCustomerId,
              orderId,
              earned: pointsEarned,
              redeemed: 0,
            });
          }
          // First paid purchase of a referred customer: pays both sides, once.
          await this.referrals.onOrderPaid(tx, {
            id: orderId,
            branchId,
            customerId: effectiveCustomerId,
            totalAmount: bill.totalDue,
            foodValue: bill.subtotal,
          });
        }

        // The parent row has been locked and re-read above, so concurrent
        // lifecycle operations serialize before financial work begins. Keep
        // this conditional transition as defence in depth for any future
        // writer that changes an order outside the shared locking helper.
        await tx.order.update({
          where: { id: orderId, status: 'OPEN' },
          data: {
            ...lockedFigures,
            status: 'PAID',
            billedAt: new Date(),
            payments: { create: paymentRows },
          },
        });
        await this.fiscalDocuments.issueFinalSettlement(tx, branchId, orderId);
        // Spain VERI*FACTU: the sale's fiscal record is written in this same transaction, so a sale
        // is never paid without it (and a failure to produce it rolls the payment back).
        await this.verifactu.recordPaidOrder(tx, orderId);
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError) {
        if (err.code === 'P2025') {
          throw new ConflictException(
            'This order was already checked out by another request.',
          );
        }
        // Same requestId arrived twice at once: the second is a replay.
        if (err.code === 'P2002' && dto.requestId) {
          return this.checkoutResult(branchId, orderId);
        }
      }
      throw err;
    }

    if (replayed) return this.checkoutResult(branchId, orderId);

    const updated = await this.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { payments: true, table: true },
    });

    if (stockSkipped.length > 0) {
      this.logger.warn(
        `Order ${updated.orderNumber}: no stock deducted for ${stockSkipped
          .map((s) => `${s.name} (${s.reason})`)
          .join(', ')}`,
      );
      await this.audit.record({
        userId,
        action: 'inventory.deduction_skipped',
        entity: 'Order',
        entityId: orderId,
        metadata: { orderNumber: updated.orderNumber, items: stockSkipped },
      });
    }

    await this.audit.record({
      userId,
      action: settlement.fullyPaid
        ? 'order.paid'
        : 'order.partial_payment_recorded',
      entity: 'Order',
      entityId: orderId,
      metadata: {
        orderNumber: updated.orderNumber,
        amountDue: bill.totalDue,
        paidNow: settlement.paidNow,
        balanceAfter: settlement.balanceAfter,
        changeDue: settlement.changeDue,
        methods: settlement.payments.map((p) => `${p.method}:${p.amount}`),
      },
    });

    this.realtime.emitToBranch(branchId, 'order.updated', {
      id: updated.id,
      ...(settlement.fullyPaid
        ? { status: 'PAID' }
        : { balanceDue: settlement.balanceAfter }),
    });
    if (settlement.fullyPaid) {
      if (settledTableId) {
        this.realtime.emitToBranch(branchId, 'table.updated', {
          id: settledTableId,
        });
      }
      void this.webhooks.emitForBranch(branchId, 'order.paid', {
        orderId: updated.id,
        orderNumber: updated.orderNumber,
        type: updated.type,
        total: Number(updated.totalAmount),
        tip: Number(updated.tipAmount),
        discount: Number(updated.discountAmount),
        couponCode: updated.couponCode,
        payments: updated.payments.map((p) => ({
          method: p.method,
          amount: Number(p.amount),
        })),
      });
    }
    return {
      ...updated,
      settlement: {
        amountDue: bill.totalDue,
        amountPaid: round2(paid + settlement.paidNow),
        balanceDue: settlement.balanceAfter,
        changeDue: settlement.changeDue,
        fullyPaid: settlement.fullyPaid,
      },
    };
  }

  // Current settlement state of an order, for answering a replayed request.
  private async checkoutResult(branchId: string, orderId: string) {
    const updated = await this.prisma.order.findFirstOrThrow({
      where: { id: orderId, branchId },
      include: { payments: true, table: true },
    });
    const amountPaid = round2(
      updated.payments.reduce((sum, p) => sum + Number(p.amount), 0),
    );
    const total = Number(updated.totalAmount);
    return {
      ...updated,
      settlement: {
        amountDue: total,
        amountPaid,
        balanceDue:
          updated.status === 'PAID'
            ? 0
            : Math.max(round2(total - amountPaid), 0),
        changeDue: round2(
          updated.payments.reduce(
            (sum, p) => sum + Number(p.changeGiven ?? 0),
            0,
          ),
        ),
        fullyPaid: updated.status === 'PAID',
      },
    };
  }

  async refund(
    branchId: string,
    orderId: string,
    userId: string,
    dto: RefundDto,
  ) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, branchId },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (order.status !== 'PAID') {
      throw new BadRequestException('Only a paid order can be refunded');
    }

    let replayed = false;
    const refund = await this.prisma.$transaction(async (tx) => {
      await this.coordinateBranch(tx, branchId);
      // The shared parent-order lock serializes refunds with checkout and all
      // other financial mutations. Reload every mutable value after it.
      await this.lockOrder(tx, branchId, orderId);
      if (dto.method === 'UPI') {
        await assertUpiEligible(tx, branchId);
      }
      const lockedOrder = await tx.order.findFirst({
        where: { id: orderId, branchId },
        select: { status: true, totalAmount: true, customerId: true },
      });
      if (!lockedOrder) throw new NotFoundException('Order not found');
      if (lockedOrder.status !== 'PAID') {
        throw new BadRequestException('Only a paid order can be refunded');
      }

      if (dto.requestId) {
        const existing = await tx.refund.findUnique({
          where: {
            orderId_clientRequestId: {
              orderId,
              clientRequestId: dto.requestId,
            },
          },
        });
        if (existing) {
          const sameIntent =
            Number(existing.amount) === dto.amount &&
            existing.method === dto.method &&
            (existing.reason ?? null) === (dto.reason ?? null);
          if (!sameIntent) {
            throw new ConflictException(
              'This refund request ID was already used with different details',
            );
          }
          replayed = true;
          return existing;
        }
      }
      const refunds = await tx.refund.findMany({ where: { orderId } });
      const alreadyRefunded = round2(
        refunds.reduce((sum, r) => sum + Number(r.amount), 0),
      );
      const refundable = round2(
        Number(lockedOrder.totalAmount) - alreadyRefunded,
      );
      if (dto.amount > refundable) {
        throw new BadRequestException(
          `Cannot refund ${dto.amount} — only ${refundable} remains refundable on this order`,
        );
      }

      const cashShiftId =
        dto.method === 'CASH'
          ? await this.cashShifts.requireActiveForCashPayment(
              tx,
              branchId,
              dto.cashDrawerId,
            )
          : null;
      const created = await tx.refund.create({
        data: {
          orderId,
          amount: dto.amount,
          reason: dto.reason,
          method: dto.method,
          createdById: userId,
          cashShiftId,
          clientRequestId: dto.requestId,
        },
      });
      await this.verifactu.recordRefund(tx, orderId, created.id, dto.amount);

      // Money-only refunds never touch stock. Stock comes back only for the
      // units the staff member says were physically returned, capped at what
      // was sold minus what earlier refunds already returned, as compensating
      // REVERSAL movements (the original consumption rows stay untouched).
      if (dto.returnedItems?.length) {
        const items = await tx.orderItem.findMany({
          where: { orderId },
          include: { stockReturns: true },
        });
        const byId = new Map(items.map((i) => [i.id, i]));
        const lines: { menuItemId: string; quantity: number }[] = [];
        for (const ret of dto.returnedItems) {
          const item = byId.get(ret.orderItemId);
          if (!item) {
            throw new BadRequestException(
              'Returned item does not belong to this order',
            );
          }
          const alreadyReturned = item.stockReturns.reduce(
            (sum, r) => sum + r.quantity,
            0,
          );
          if (ret.quantity > item.quantity - alreadyReturned) {
            throw new BadRequestException(
              `Cannot return ${ret.quantity} x ${item.nameSnapshot} — only ${item.quantity - alreadyReturned} left to return`,
            );
          }
          await tx.orderItemStockReturn.create({
            data: {
              orderItemId: item.id,
              refundId: created.id,
              quantity: ret.quantity,
            },
          });
          item.stockReturns.push({ quantity: ret.quantity } as never);
          lines.push({ menuItemId: item.menuItemId, quantity: ret.quantity });
        }
        await this.inventory.restoreForReturn(
          tx,
          branchId,
          userId,
          orderId,
          lines,
        );
      }

      if (dto.method === 'STORE_CREDIT' && lockedOrder.customerId) {
        // Atomic increment, not read-then-write: two concurrent
        // STORE_CREDIT refunds for the same customer (from different
        // orders) could otherwise both read the same stale walletBalance
        // and one credit would be silently lost.
        await tx.customer.update({
          where: { id: lockedOrder.customerId },
          data: { walletBalance: { increment: dto.amount } },
        });
      }

      return created;
    });

    if (!replayed) {
      this.realtime.emitToBranch(branchId, 'order.updated', { id: orderId });
      await this.audit.record({
        userId,
        action: 'order.refunded',
        entity: 'Order',
        entityId: orderId,
        metadata: {
          orderNumber: order.orderNumber,
          amount: dto.amount,
          method: dto.method,
          reason: dto.reason,
        },
      });
    }

    return refund;
  }

  async mergeOrders(
    branchId: string,
    targetOrderId: string,
    sourceOrderId: string,
  ) {
    if (targetOrderId === sourceOrderId) {
      throw new BadRequestException('Cannot merge an order into itself');
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.coordinateBranch(tx, branchId);
      for (const orderId of [targetOrderId, sourceOrderId].sort()) {
        await this.lockOrder(tx, branchId, orderId);
      }
      const orders = await tx.order.findMany({
        where: { id: { in: [targetOrderId, sourceOrderId] }, branchId },
        include: { payments: { select: { id: true } }, financialContext: true },
      });
      const target = orders.find((order) => order.id === targetOrderId);
      const source = orders.find((order) => order.id === sourceOrderId);
      if (!target || !source) throw new NotFoundException('Order not found');
      if (target.status !== 'OPEN' || source.status !== 'OPEN') {
        throw new BadRequestException('Both orders must be open to merge');
      }
      this.assertNoPayments(target);
      this.assertNoPayments(source);
      const a = target.financialContext;
      const b = source.financialContext;
      if (
        (a === null) !== (b === null) ||
        (a &&
          b &&
          (a.taxProfileVersionId !== b.taxProfileVersionId ||
            a.currency !== b.currency ||
            a.locale !== b.locale ||
            a.timezone !== b.timezone ||
            a.taxRegime !== b.taxRegime ||
            a.taxMode !== b.taxMode ||
            !isDeepStrictEqual(a.profileSnapshot, b.profileSnapshot)))
      ) {
        throw new ConflictException(
          'Orders with different financial contexts cannot be merged safely',
        );
      }
      await this.lockTables(tx, [target.tableId, source.tableId]);

      await tx.orderItem.updateMany({
        where: { orderId: sourceOrderId },
        data: { orderId: targetOrderId },
      });
      await tx.kot.updateMany({
        where: { orderId: sourceOrderId },
        data: { orderId: targetOrderId },
      });

      const items = await tx.orderItem.findMany({
        where: { orderId: targetOrderId },
      });
      const lines = items.map((item) =>
        priceLine({
          quantity: item.quantity,
          unitPriceInclusive: Number(item.lineTotal) / item.quantity,
          taxRatePercent: Number(item.taxRateSnapshot),
        }),
      );
      // Discount is intentionally not recomputed here — it's re-entered at
      // checkout time for the merged bill, same as any other order.
      const totals = computeOrderTotals(lines);

      const result = await tx.order.update({
        where: { id: targetOrderId },
        data: {
          subtotal: totals.subtotal,
          taxAmount: totals.taxAmount,
          totalAmount: totals.subtotal,
        },
        include: { items: true },
      });

      await tx.order.update({
        where: { id: sourceOrderId },
        data: {
          status: 'CANCELLED',
          notes: `Merged into order ${target.orderNumber}`,
        },
      });

      if (source.tableId && source.tableId !== target.tableId) {
        await this.releaseTableIfIdle(tx, source.tableId, sourceOrderId);
      }

      return result;
    });

    this.realtime.emitToBranch(branchId, 'order.updated', {
      id: targetOrderId,
    });
    this.realtime.emitToBranch(branchId, 'order.updated', {
      id: sourceOrderId,
    });
    return this.getOrder(branchId, updated.id);
  }

  private buildLine(
    cartItem: CartItemDto,
    menuItemById: Map<string, Prisma.MenuItemGetPayload<Record<string, never>>>,
    modifierById: Map<string, Prisma.ModifierGetPayload<Record<string, never>>>,
    taxMode: TaxMode,
    allowCustomPortion: boolean,
  ) {
    const menuItem = menuItemById.get(cartItem.menuItemId);
    if (!menuItem) throw new BadRequestException('Menu item not found');

    // Portion decides the base price and a label baked into the name
    // snapshot, so KOTs, receipts, KDS and reports all show "(Half)" etc.
    let portionBase = Number(menuItem.price);
    let portionSuffix = '';
    if (cartItem.portion === 'HALF' || cartItem.portion === 'FULL') {
      if (menuItem.halfPrice == null) {
        throw new BadRequestException(
          `${menuItem.name} has no half/full portions`,
        );
      }
      if (cartItem.portion === 'HALF') portionBase = Number(menuItem.halfPrice);
      // Staff may type their own price for Half/Full too.
      if (allowCustomPortion && cartItem.customPrice != null) {
        portionBase = cartItem.customPrice;
      }
      portionSuffix = cartItem.portion === 'HALF' ? ' (Half)' : ' (Full)';
    } else if (cartItem.portion === 'CUSTOM') {
      if (!allowCustomPortion) {
        throw new BadRequestException('Custom portions are staff-only');
      }
      if (cartItem.customPrice == null) {
        throw new BadRequestException('Custom portion needs a price');
      }
      portionBase = cartItem.customPrice;
      portionSuffix = ` (${cartItem.customLabel || 'Custom'})`;
    }

    const selectedModifiers = cartItem.modifierIds.map((id) => {
      const modifier = modifierById.get(id);
      if (!modifier) throw new BadRequestException('Modifier not found');
      return modifier;
    });

    const basePrice = portionBase;
    const modifierTotal = selectedModifiers.reduce(
      (sum, m) => sum + Number(m.priceAdjustment),
      0,
    );
    const taxRatePercent = Number(menuItem.taxRatePercent);
    // In EXCLUSIVE mode (US sales tax) menuItem.price + modifiers is the
    // pre-tax price, so it's grossed up to the inclusive amount here — the
    // one conversion point; everything past this line (priceLine, the
    // stored lineTotal/unitPriceSnapshot, receipts) works off that
    // inclusive figure exactly as the original India-only pricing did, so
    // "qty × unit price" on a receipt still reconciles to the line total.
    const unitPriceInclusive = toEffectiveInclusiveUnitPrice(
      round2(basePrice + modifierTotal),
      taxRatePercent,
      taxMode,
    );

    const priced = priceLine({
      quantity: cartItem.quantity,
      unitPriceInclusive,
      taxRatePercent,
    });

    return {
      cartItem,
      menuItem: {
        id: menuItem.id,
        name: menuItem.name + portionSuffix,
        price: unitPriceInclusive - round2(modifierTotal),
        taxRatePercent,
      },
      selectedModifiers,
      priced,
    };
  }

  // Next number for today: highest existing sequence + 1, not a row count. A
  // count collides with an existing number as soon as any earlier order of the
  // day has been deleted (orders.delete). The transaction-scoped advisory lock
  // makes the read/increment/create sequence atomic for this branch and day,
  // including across multiple NestJS processes and LAN terminals, without a
  // schema-level counter or an in-process mutex.
  private async nextOrderNumber(
    tx: Prisma.TransactionClient,
    branchId: string,
  ): Promise<string> {
    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    await tx.$queryRaw<{ locked: number }[]>(Prisma.sql`
      SELECT 1::int AS "locked"
      FROM pg_advisory_xact_lock(hashtext(${branchId}), hashtext(${datePart}))
    `);
    const latest = await tx.order.findFirst({
      where: { branchId, orderNumber: { startsWith: `${datePart}-` } },
      orderBy: { orderNumber: 'desc' },
      select: { orderNumber: true },
    });
    const last = latest ? Number(latest.orderNumber.split('-')[1]) : 0;
    const next = (Number.isFinite(last) ? last : 0) + 1;
    return `${datePart}-${String(next).padStart(4, '0')}`;
  }

  /**
   * Every selected modifier must belong to a group attached to that menu
   * item in this branch — otherwise a caller could price an item with some
   * other item's (or another tenant's) modifiers. For guest-facing orders
   * the group's min/max/required limits are enforced too.
   */
  private async validateModifierSelections(
    branchId: string,
    items: CartItemDto[],
    enforceLimits: boolean,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    if (!enforceLimits && items.every((i) => i.modifierIds.length === 0))
      return;
    const links = await db.menuItemModifierGroup.findMany({
      where: {
        menuItemId: { in: [...new Set(items.map((i) => i.menuItemId))] },
        modifierGroup: { branchId },
      },
      include: {
        modifierGroup: { include: { modifiers: { select: { id: true } } } },
      },
    });
    for (const item of items) {
      const groups = links
        .filter((l) => l.menuItemId === item.menuItemId)
        .map((l) => l.modifierGroup);
      const allowed = new Set(
        groups.flatMap((g) => g.modifiers.map((m) => m.id)),
      );
      if (item.modifierIds.some((id) => !allowed.has(id))) {
        throw new BadRequestException(
          'A selected option is not available for this item',
        );
      }
      if (!enforceLimits) continue;
      for (const g of groups) {
        const picked = item.modifierIds.filter((id) =>
          g.modifiers.some((m) => m.id === id),
        ).length;
        const min = g.isRequired ? Math.max(1, g.minSelect) : g.minSelect;
        if (picked < min || picked > g.maxSelect) {
          throw new BadRequestException(
            `Choose ${min === g.maxSelect ? min : `${min}–${g.maxSelect}`} option(s) for "${g.name}"`,
          );
        }
      }
    }
  }

  /** True when a scheduled order is still too far off to cook. */
  private isDeferred(scheduledFor?: Date): boolean {
    return (
      !!scheduledFor &&
      scheduledFor.getTime() > Date.now() + OrdersService.SCHEDULE_LEAD_MS
    );
  }

  private static readonly SCHEDULE_LEAD_MS = 25 * 60_000;

  /**
   * Sends scheduled orders to the kitchen once they are within the lead
   * window. Safe to call repeatedly: an order that already has tickets (or
   * is still awaiting acceptance / was rejected) is skipped.
   */
  async releaseDueScheduledOrders(): Promise<number> {
    const due = await this.prisma.order.findMany({
      where: {
        status: 'OPEN',
        acceptance: { in: ['NOT_REQUIRED', 'ACCEPTED'] },
        scheduledFor: {
          lte: new Date(Date.now() + OrdersService.SCHEDULE_LEAD_MS),
        },
        kots: { none: {} },
      },
      include: { items: true },
    });
    for (const order of due) {
      await this.prisma.$transaction((tx) =>
        this.generateKots(tx, order.id, order.branchId, order.items),
      );
      this.realtime.emitToBranch(order.branchId, 'kot.updated', {
        orderId: order.id,
      });
      try {
        await this.notifications.notifyByPermission(
          order.branchId,
          'kds.manage',
          {
            type: 'order.new',
            title: 'Scheduled order is due',
            body: `Order ${order.orderNumber} (${order.type.replace('_', ' ')})`,
            entity: 'Order',
            entityId: order.id,
          },
        );
      } catch (err) {
        this.logger.warn(
          `Failed to notify scheduled order ${order.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return due.length;
  }

  private async generateKots(
    tx: Prisma.TransactionClient,
    orderId: string,
    branchId: string,
    orderItems: { id: string; menuItemId: string }[],
  ) {
    const stationLookup = await tx.menuItem.findMany({
      where: { id: { in: orderItems.map((i) => i.menuItemId) } },
      select: { id: true, stationId: true },
    });
    const stationByMenuItem = new Map(
      stationLookup.map((m) => [m.id, m.stationId]),
    );

    const itemsByStation = new Map<string | null, typeof orderItems>();
    for (const item of orderItems) {
      const stationId = stationByMenuItem.get(item.menuItemId) ?? null;
      const bucket = itemsByStation.get(stationId) ?? [];
      bucket.push(item);
      itemsByStation.set(stationId, bucket);
    }

    // Start after any KOTs this order already has — addItems() can call this
    // a second time for a later round, and ticket numbers must stay unique
    // per order for kitchen staff to tell rounds apart.
    let ticketSeq = (await tx.kot.count({ where: { orderId } })) + 1;
    for (const [stationId, items] of itemsByStation) {
      const kot = await tx.kot.create({
        data: {
          orderId,
          stationId: stationId ?? undefined,
          ticketNumber: `${orderId.slice(-6)}-${ticketSeq++}`,
          items: { create: items.map((item) => ({ orderItemId: item.id })) },
        },
      });
      this.realtime.emitToBranch(branchId, 'kot.created', {
        id: kot.id,
        stationId,
      });
    }
  }

  // Moves a kitchen ticket one step forward (NEW -> ACCEPTED -> PREPARING ->
  // READY -> SERVED). The move is checked against the shared state machine and
  // applied as a compare-and-set on the status the caller saw, so a stale
  // screen or a double tap can neither skip a step nor repeat one. Asking for
  // the status the ticket already has is a harmless no-op (no second
  // timestamp, event or notification).
  async updateKotStatus(
    branchId: string,
    kotId: string,
    status: string,
    userId?: string,
  ) {
    if (!(KOT_FORWARD_STATUSES as readonly string[]).includes(status)) {
      throw new BadRequestException(
        'A ticket can only move to accepted, preparing, ready or served - use reject to decline it',
      );
    }
    const target = status as (typeof KOT_FORWARD_STATUSES)[number];
    const kot = await this.prisma.kot.findFirst({
      where: { id: kotId, order: { branchId } },
      include: {
        order: {
          select: {
            id: true,
            orderNumber: true,
            table: { select: { assignedWaiterId: true, number: true } },
          },
        },
      },
    });
    if (!kot) throw new NotFoundException('KOT not found');
    if (kot.status === target) return kot;
    if (!canTransitionKot(kot.status, target)) {
      throw new ConflictException(
        `This ticket is ${kot.status.toLowerCase()} - it cannot move to ${target.toLowerCase()}. Refresh to see its current state.`,
      );
    }

    const now = new Date();
    const stamps: Prisma.KotUpdateManyMutationInput = {};
    if (target === 'ACCEPTED') stamps.acceptedAt = now;
    if (target === 'READY') stamps.readyAt = now;
    if (target === 'SERVED') stamps.servedAt = now;

    const updated = await this.prisma.$transaction(async (tx) => {
      const moved = await tx.kot.updateMany({
        where: { id: kotId, status: kot.status },
        data: {
          status: target,
          ...stamps,
          ...(target === 'ACCEPTED' && userId ? { acceptedById: userId } : {}),
        },
      });
      if (moved.count === 0) {
        throw new ConflictException(
          'This ticket was just updated by someone else - refresh to see its current state',
        );
      }
      await tx.kotItem.updateMany({
        where: { kotId },
        data: { status: target },
      });
      return tx.kot.findUniqueOrThrow({ where: { id: kotId } });
    });

    this.realtime.emitToBranch(branchId, 'kot.updated', updated);
    this.realtime.emitToBranch(branchId, 'order.updated', {
      id: kot.order.id,
    });
    await this.audit.record({
      userId,
      action: 'kot.status_changed',
      entity: 'Kot',
      entityId: kotId,
      metadata: {
        orderNumber: kot.order.orderNumber,
        ticketNumber: kot.ticketNumber,
        from: kot.status,
        to: target,
      },
    });

    // Waiter assignment lives on Table (assignedWaiterId), not Order — a
    // KOT's order carries a table only for dine-in; takeaway/delivery orders
    // have no table and therefore no assigned waiter to notify, which is
    // exactly the "skip silently if not set" case.
    const assignedWaiterId = kot.order.table?.assignedWaiterId;
    if (target === 'READY' && assignedWaiterId) {
      try {
        await this.notifications.notifyUser(assignedWaiterId, branchId, {
          type: 'order.ready',
          title: 'Order ready',
          body: kot.order.table
            ? `Order ${kot.order.orderNumber} — Table ${kot.order.table.number} is ready to serve`
            : `Order ${kot.order.orderNumber} is ready to serve`,
          entity: 'Order',
          entityId: kot.order.id,
        });
      } catch (err) {
        this.logger.warn(
          `Failed to send order.ready notification for order ${kot.order.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return updated;
  }

  // The kitchen declining a ticket. It is never a silent disappearance: the
  // ticket is kept as REJECTED with who/when/why, the guest-facing order is
  // updated to match, and an audit row is written.
  //   - NEW / ACCEPTED: any kitchen user may reject.
  //   - PREPARING: food is already in progress, so the caller must confirm it
  //     explicitly and hold orders.cancel as well (checked by the controller
  //     via `mayRejectStarted`).
  //   - READY / SERVED / already withdrawn: not rejectable.
  // If this was the order's only live ticket and nothing is paid, the whole
  // order is withdrawn (source KITCHEN_REJECTED) so the table is freed and the
  // order stops showing as open. If other rounds are still live, only this
  // ticket's lines come off the bill.
  async rejectKot(
    branchId: string,
    kotId: string,
    userId: string,
    input: {
      reason: string;
      confirmStarted?: boolean;
      mayRejectStarted: boolean;
    },
  ) {
    const reason = input.reason.trim();
    if (!reason) throw new BadRequestException('A reason is required');
    const kot = await this.prisma.kot.findFirst({
      where: { id: kotId, order: { branchId } },
      include: {
        items: { include: { orderItem: true } },
        order: { include: { kots: true, payments: true } },
      },
    });
    if (!kot) throw new NotFoundException('KOT not found');
    const current = kot.status;
    if (current === 'REJECTED') return kot;
    if (!canTransitionKot(current, 'REJECTED')) {
      throw new ConflictException(
        `This ticket is ${current.toLowerCase()} - it can no longer be rejected`,
      );
    }
    const started = (KOT_STARTED_STATUSES as readonly string[]).includes(
      current,
    );
    if (started) {
      if (!input.mayRejectStarted) {
        throw new ForbiddenException(
          'The kitchen has already started this ticket - only a manager can reject it',
        );
      }
      if (!input.confirmStarted) {
        throw new ConflictException({
          statusCode: 409,
          code: 'KITCHEN_STARTED',
          message:
            'This ticket is already being prepared. Confirm to reject it anyway - the food in progress will be wasted.',
        });
      }
    }
    const order = kot.order;
    if (order.status !== 'OPEN') {
      throw new ConflictException('This order is no longer open');
    }
    if (order.payments.length > 0) {
      throw new BadRequestException(
        'This order already has a payment - refund it instead of rejecting a ticket',
      );
    }

    const otherLive = order.kots.some(
      (k) => k.id !== kotId && !['CANCELLED', 'REJECTED'].includes(k.status),
    );
    const rejectedLines = kot.items.map((i) => ({
      item: i.orderItem.nameSnapshot,
      quantity: i.orderItem.quantity,
      lineTotal: i.orderItem.lineTotal.toString(),
    }));

    await this.prisma.$transaction(async (tx) => {
      // Order first, then the ticket: checkout and item mutations use the
      // same parent lock, so a rejection cannot cancel or remove lines from
      // an order that settled while this request was waiting.
      await this.coordinateBranch(tx, branchId);
      await this.lockOrder(tx, branchId, kot.order.id);
      const lockedTickets = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT "id"
        FROM "kots"
        WHERE "id" = ${kotId} AND "orderId" = ${kot.order.id}
        FOR UPDATE
      `);
      if (lockedTickets.length === 0)
        throw new NotFoundException('KOT not found');
      const currentKot = await tx.kot.findUnique({
        where: { id: kotId },
        include: {
          items: true,
          order: { include: { kots: true, payments: true } },
        },
      });
      if (!currentKot) throw new NotFoundException('KOT not found');
      if (currentKot.status === 'REJECTED') {
        throw new ConflictException('This ticket was already rejected');
      }
      if (!canTransitionKot(currentKot.status, 'REJECTED')) {
        throw new ConflictException(
          `This ticket is ${currentKot.status.toLowerCase()} - it can no longer be rejected`,
        );
      }
      const currentlyStarted = (
        KOT_STARTED_STATUSES as readonly string[]
      ).includes(currentKot.status);
      if (currentlyStarted && !input.mayRejectStarted) {
        throw new ForbiddenException(
          'The kitchen has already started this ticket - only a manager can reject it',
        );
      }
      if (currentlyStarted && !input.confirmStarted) {
        throw new ConflictException({
          statusCode: 409,
          code: 'KITCHEN_STARTED',
          message:
            'This ticket is already being prepared. Confirm to reject it anyway - the food in progress will be wasted.',
        });
      }
      if (currentKot.order.status !== 'OPEN') {
        throw new ConflictException('This order is no longer open');
      }
      this.assertNoPayments(currentKot.order);
      const currentOtherLive = currentKot.order.kots.some(
        (ticket) =>
          ticket.id !== kotId &&
          !['CANCELLED', 'REJECTED'].includes(ticket.status),
      );
      const currentLineIds = currentKot.items.map((item) => item.orderItemId);
      const moved = await tx.kot.updateMany({
        where: { id: kotId, status: currentKot.status },
        data: {
          status: 'REJECTED',
          rejectedAt: new Date(),
          rejectedById: userId,
          rejectReason: reason,
        },
      });
      if (moved.count === 0) {
        throw new ConflictException(
          'This ticket was just updated by someone else - refresh to see its current state',
        );
      }
      await tx.kotItem.updateMany({
        where: { kotId },
        data: { status: 'CANCELLED' },
      });

      if (!currentOtherLive) {
        await this.lockTables(tx, [currentKot.order.tableId]);
        const flipped = await tx.order.updateMany({
          where: { id: currentKot.order.id, status: 'OPEN' },
          data: {
            status: 'CANCELLED',
            cancelReason: reason,
            cancelledAt: new Date(),
            cancelledById: userId,
            cancelSource: 'KITCHEN_REJECTED',
          },
        });
        if (flipped.count === 0) {
          throw new ConflictException(
            'This order was just paid or changed - refresh and check it',
          );
        }
        await this.releaseTableIfIdle(
          tx,
          currentKot.order.tableId,
          currentKot.order.id,
        );
        return;
      }

      // Another round is still being worked: take only this ticket's lines
      // off the bill so the guest is not charged for what was refused. Its
      // KotItem rows are removed with the lines, so the rejected lines are
      // preserved in the audit snapshot below.
      if (currentLineIds.length > 0) {
        await tx.orderItem.deleteMany({
          where: { id: { in: currentLineIds } },
        });
        await this.recomputeTotals(tx, currentKot.order.id);
      }
    });

    this.realtime.emitToBranch(branchId, 'kot.updated', {
      id: kotId,
      orderId: order.id,
      status: 'REJECTED',
    });
    this.emitOrderWithdrawn(
      branchId,
      order.id,
      otherLive ? null : order.tableId,
    );
    if (otherLive) {
      this.realtime.emitToBranch(branchId, 'order.updated', { id: order.id });
    }
    await this.audit.record({
      userId,
      action: 'kot.rejected',
      entity: 'Kot',
      entityId: kotId,
      metadata: {
        orderNumber: order.orderNumber,
        ticketNumber: kot.ticketNumber,
        from: current,
        reason,
        wholeOrderCancelled: !otherLive,
        kitchenStarted: started,
        lines: rejectedLines,
      },
    });

    try {
      await this.notifications.notifyByPermission(branchId, 'orders.create', {
        type: 'order.rejected',
        title: 'Kitchen rejected a ticket',
        body: `Order ${order.orderNumber}: ${reason}`,
        entity: 'Order',
        entityId: order.id,
      });
    } catch (err) {
      this.logger.warn(
        `Failed to notify staff of rejected ticket ${kotId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    return this.prisma.kot.findUniqueOrThrow({ where: { id: kotId } });
  }

  async setKotPriority(branchId: string, kotId: string, isPriority: boolean) {
    const kot = await this.prisma.kot.findFirst({
      where: { id: kotId, order: { branchId } },
    });
    if (!kot) throw new NotFoundException('KOT not found');

    const updated = await this.prisma.kot.update({
      where: { id: kotId },
      data: { isPriority },
    });
    this.realtime.emitToBranch(branchId, 'kot.updated', updated);
    return updated;
  }
}
