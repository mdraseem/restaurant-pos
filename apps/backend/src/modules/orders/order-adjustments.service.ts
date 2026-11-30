import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { CreateOrderDiscountAdjustmentDto } from '@nodedr-restaurant/types';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { lockBranchRestaurantFinancialState } from '../../common/financial/restaurant-coordination';
import {
  allocateDiscountMinorUnits,
  type DiscountTaxTreatment,
} from './discount-allocation';

const minorUnits = (amount: Prisma.Decimal) => {
  const fixed = amount.toFixed(2);
  const [whole, fraction] = fixed.split('.');
  const value = Number(`${whole}${fraction}`);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new BadRequestException(
      'Order line amount cannot be represented in minor units',
    );
  }
  return value;
};

const canonicalIntent = (
  orderId: string,
  dto: CreateOrderDiscountAdjustmentDto,
) =>
  JSON.stringify({
    orderId,
    scope: dto.scope,
    targetOrderItemId: dto.targetOrderItemId ?? null,
    requestedDiscountMinor: dto.requestedDiscountMinor,
    eligibleOrderItemIds: [...dto.eligibleOrderItemIds].sort(),
    reason: dto.reason.trim().replace(/\s+/g, ' '),
  });

@Injectable()
export class OrderAdjustmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async lockOrder(
    tx: Prisma.TransactionClient,
    branchId: string,
    orderId: string,
  ) {
    const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT "id" FROM "orders"
      WHERE "id" = ${orderId} AND "branchId" = ${branchId}
      FOR UPDATE
    `);
    if (rows.length === 0) throw new NotFoundException('Order not found');
  }

  async createDiscount(
    branchId: string,
    orderId: string,
    userId: string,
    dto: CreateOrderDiscountAdjustmentDto,
  ) {
    const canonical = canonicalIntent(orderId, dto);
    const payloadHash = createHash('sha256').update(canonical).digest('hex');
    return this.prisma.$transaction(async (tx) => {
      await lockBranchRestaurantFinancialState(tx, branchId);
      await this.lockOrder(tx, branchId, orderId);
      const existing = await tx.orderAdjustment.findUnique({
        where: { orderId_requestId: { orderId, requestId: dto.requestId } },
      });
      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          throw new ConflictException(
            'This request ID was already used for a different adjustment',
          );
        }
        return existing;
      }

      const order = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        include: {
          items: true,
          payments: { select: { id: true } },
          financialContext: true,
        },
      });
      if (order.status !== 'OPEN')
        throw new ConflictException('Only an open order can be adjusted');
      if (order.payments.length > 0)
        throw new ConflictException(
          'An order with payments cannot be adjusted',
        );
      if (!order.financialContext)
        throw new ConflictException(
          'This legacy order has no financial context',
        );
      if (
        await tx.fiscalDocument.count({
          where: { orderId, issuedAt: { not: null } },
        })
      ) {
        throw new ConflictException(
          'An order with an issued fiscal document cannot be adjusted',
        );
      }

      const itemById = new Map(order.items.map((item) => [item.id, item]));
      for (const id of dto.eligibleOrderItemIds) {
        if (!itemById.has(id))
          throw new BadRequestException(
            'Eligible item does not belong to this order',
          );
      }
      if (dto.scope === 'LINE' && !itemById.has(dto.targetOrderItemId!)) {
        throw new BadRequestException(
          'Target item does not belong to this order',
        );
      }

      const active = await tx.orderAdjustment.findMany({
        where: { orderId, status: 'ACTIVE', type: 'DISCOUNT' },
        select: { allocationSnapshot: true },
      });
      const alreadyAllocated = new Map<string, number>();
      for (const adjustment of active) {
        const snapshot = adjustment.allocationSnapshot as {
          allocations?: { orderItemId: string; discountMinor: number }[];
        } | null;
        for (const allocation of snapshot?.allocations ?? []) {
          alreadyAllocated.set(
            allocation.orderItemId,
            (alreadyAllocated.get(allocation.orderItemId) ?? 0) +
              allocation.discountMinor,
          );
        }
      }
      const lines = order.items.map((item) => ({
        orderItemId: item.id,
        grossMinor: Math.max(
          0,
          minorUnits(item.lineTotal) - (alreadyAllocated.get(item.id) ?? 0),
        ),
        taxTreatment: (Number(item.taxRateSnapshot) === 0
          ? 'GST_FREE'
          : 'TAXABLE') as DiscountTaxTreatment,
      }));
      let allocations;
      try {
        allocations = allocateDiscountMinorUnits({
          requestedDiscountMinor: dto.requestedDiscountMinor,
          eligibleOrderItemIds: dto.eligibleOrderItemIds,
          lines,
        });
      } catch (error) {
        throw new BadRequestException(
          error instanceof Error
            ? error.message
            : 'Invalid discount allocation',
        );
      }
      const snapshot = {
        version: 1,
        currency: order.financialContext.currency,
        financialContextId: order.financialContext.id,
        payloadHash,
        eligibleOrderItemIds: [...dto.eligibleOrderItemIds].sort(),
        allocations: allocations.map((line) => ({
          orderItemId: line.orderItemId,
          grossMinor: line.grossMinor,
          discountMinor: line.discountMinor,
          taxTreatment: line.taxTreatment,
          taxRateBasisPoints: Math.round(
            Number(itemById.get(line.orderItemId)!.taxRateSnapshot) * 100,
          ),
        })),
      };
      const adjustment = await tx.orderAdjustment.create({
        data: {
          orderId,
          branchId,
          financialContextId: order.financialContext.id,
          scope: dto.scope,
          type: 'DISCOUNT',
          targetOrderItemId: dto.targetOrderItemId ?? null,
          eligibleOrderItemIds: snapshot.eligibleOrderItemIds,
          requestedAmount: new Prisma.Decimal(dto.requestedDiscountMinor).div(
            100,
          ),
          effectiveAmount: new Prisma.Decimal(dto.requestedDiscountMinor).div(
            100,
          ),
          allocationSnapshot: snapshot,
          reason: dto.reason.trim().replace(/\s+/g, ' '),
          requestId: dto.requestId,
          payloadHash,
          createdById: userId,
        },
      });
      await this.audit.record(
        {
          userId,
          action: 'order.adjustment_created',
          entity: 'OrderAdjustment',
          entityId: adjustment.id,
          metadata: {
            orderId,
            requestedDiscountMinor: dto.requestedDiscountMinor,
            payloadHash,
          },
        },
        tx,
      );
      return adjustment;
    });
  }

  async list(branchId: string, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, branchId },
      select: { id: true },
    });
    if (!order) throw new NotFoundException('Order not found');
    return this.prisma.orderAdjustment.findMany({
      where: { orderId, branchId },
      orderBy: { createdAt: 'asc' },
    });
  }
}
