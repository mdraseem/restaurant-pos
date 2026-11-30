import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  DeliveryStatusDto,
  DeliveryZoneDto,
  DeliveryZoneUpdateDto,
} from '@nodedr-restaurant/types';
import { PrismaService } from '../../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { lockBranchRestaurantFinancialState } from '../../common/financial/restaurant-coordination';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import { WebhooksService } from '../webhooks/webhooks.service';

// Forward-only lifecycle; FAILED is reachable from any open state.
const NEXT: Record<DeliveryStatusDto, DeliveryStatusDto[]> = {
  UNASSIGNED: ['ASSIGNED', 'FAILED'],
  ASSIGNED: ['PICKED_UP', 'UNASSIGNED', 'FAILED'],
  PICKED_UP: ['DELIVERED', 'FAILED'],
  DELIVERED: [],
  FAILED: ['UNASSIGNED'],
};

const ORDER_INCLUDE = {
  driver: { select: { id: true, name: true } },
  deliveryZone: { select: { id: true, name: true } },
} as const;

@Injectable()
export class DeliveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly webhooks: WebhooksService,
  ) {}

  // --- Zones ---------------------------------------------------------------

  listZones(branchId: string) {
    return this.prisma.deliveryZone.findMany({
      where: { branchId },
      orderBy: { name: 'asc' },
    });
  }

  async createZone(branchId: string, dto: DeliveryZoneDto) {
    return this.prisma.$transaction(async (tx) => {
      await lockBranchRestaurantFinancialState(tx, branchId);
      await this.assertPincodesFree(branchId, dto.pincodes, undefined, tx);
      return tx.deliveryZone.create({ data: { ...dto, branchId } });
    });
  }

  async updateZone(branchId: string, id: string, dto: DeliveryZoneUpdateDto) {
    return this.prisma.$transaction(async (tx) => {
      await lockBranchRestaurantFinancialState(tx, branchId);
      await this.getZone(branchId, id, tx);
      if (dto.pincodes)
        await this.assertPincodesFree(branchId, dto.pincodes, id, tx);
      return tx.deliveryZone.update({ where: { id }, data: dto });
    });
  }

  async deleteZone(branchId: string, id: string) {
    await this.prisma.$transaction(async (tx) => {
      await lockBranchRestaurantFinancialState(tx, branchId);
      await this.getZone(branchId, id, tx);
      // Orders keep their snapshotted fee; the zone link is set null.
      await tx.deliveryZone.delete({ where: { id } });
    });
    return { ok: true };
  }

  private async getZone(
    branchId: string,
    id: string,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const zone = await db.deliveryZone.findFirst({
      where: { id, branchId },
    });
    if (!zone) throw new NotFoundException('Delivery zone not found');
    return zone;
  }

  /** A pincode may belong to only one active zone, or quotes would be ambiguous. */
  private async assertPincodesFree(
    branchId: string,
    pincodes: string[],
    exceptId?: string,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const clash = await db.deliveryZone.findFirst({
      where: {
        branchId,
        isActive: true,
        pincodes: { hasSome: pincodes },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { name: true },
    });
    if (clash)
      throw new BadRequestException(
        `A pincode is already covered by the zone "${clash.name}"`,
      );
  }

  /** Public-safe quote: fee/ETA for a pincode, no zone internals. */
  async quote(branchId: string, pincode: string) {
    const zone = await this.prisma.deliveryZone.findFirst({
      where: { branchId, isActive: true, pincodes: { has: pincode } },
    });
    if (!zone) return { deliverable: false as const };
    return {
      deliverable: true as const,
      zoneName: zone.name,
      fee: Number(zone.fee),
      minOrderAmount: Number(zone.minOrderAmount),
      etaMinutes: zone.etaMinutes,
    };
  }

  // --- Deliveries ----------------------------------------------------------

  /** Active deliveries, or history (DELIVERED/FAILED) when history=true. */
  list(branchId: string, history = false) {
    return this.prisma.order.findMany({
      where: {
        branchId,
        type: 'DELIVERY',
        status: { not: 'CANCELLED' },
        deliveryStatus: history
          ? { in: ['DELIVERED', 'FAILED'] }
          : { in: ['UNASSIGNED', 'ASSIGNED', 'PICKED_UP'] },
      },
      include: ORDER_INCLUDE,
      orderBy: { createdAt: history ? 'desc' : 'asc' },
      take: 200,
    });
  }

  /** Staff who can be assigned: active users with access to this branch. */
  listDrivers(branchId: string) {
    return this.prisma.user.findMany({
      where: {
        isActive: true,
        branches: { some: { branchId } },
        role: { name: 'DELIVERY_STAFF' },
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  async assignDriver(branchId: string, orderId: string, driverId: string) {
    const order = await this.getDelivery(branchId, orderId);
    if (!['UNASSIGNED', 'ASSIGNED'].includes(order.deliveryStatus ?? ''))
      throw new BadRequestException(
        'This delivery can no longer be reassigned',
      );
    const driver = await this.prisma.user.findFirst({
      where: { id: driverId, isActive: true, branches: { some: { branchId } } },
      select: { id: true },
    });
    if (!driver)
      throw new BadRequestException('Driver not found for this branch');
    return this.save(branchId, orderId, {
      driverId,
      deliveryStatus: 'ASSIGNED',
    });
  }

  async setStatus(
    branchId: string,
    orderId: string,
    status: DeliveryStatusDto,
  ) {
    const order = await this.getDelivery(branchId, orderId);
    const current: DeliveryStatusDto = order.deliveryStatus ?? 'UNASSIGNED';
    if (!NEXT[current].includes(status))
      throw new BadRequestException(`Cannot move from ${current} to ${status}`);
    if (status === 'PICKED_UP' && !order.driverId)
      throw new BadRequestException('Assign a driver first');
    return this.save(branchId, orderId, {
      deliveryStatus: status,
      ...(status === 'UNASSIGNED' ? { driverId: null } : {}),
      ...(status === 'DELIVERED' ? { deliveredAt: new Date() } : {}),
    });
  }

  private async getDelivery(branchId: string, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, branchId, type: 'DELIVERY' },
    });
    if (!order) throw new NotFoundException('Delivery order not found');
    return order;
  }

  private async save(
    branchId: string,
    orderId: string,
    data: {
      driverId?: string | null;
      deliveryStatus: DeliveryStatusDto;
      deliveredAt?: Date;
    },
  ) {
    const updated = await this.prisma.$transaction(async (tx) => {
      await lockBranchRestaurantFinancialState(tx, branchId);
      const locked = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT "id" FROM "orders"
        WHERE "id" = ${orderId} AND "branchId" = ${branchId}
        FOR UPDATE
      `);
      if (locked.length === 0)
        throw new NotFoundException('Delivery order not found');
      const order = await tx.order.findFirst({
        where: { id: orderId, branchId, type: 'DELIVERY' },
      });
      if (!order) throw new NotFoundException('Delivery order not found');
      const current: DeliveryStatusDto = order.deliveryStatus ?? 'UNASSIGNED';
      if (typeof data.driverId === 'string') {
        if (!['UNASSIGNED', 'ASSIGNED'].includes(current)) {
          throw new BadRequestException(
            'This delivery can no longer be reassigned',
          );
        }
        const driver = await tx.user.findFirst({
          where: {
            id: data.driverId,
            isActive: true,
            branches: { some: { branchId } },
          },
          select: { id: true },
        });
        if (!driver)
          throw new BadRequestException('Driver not found for this branch');
      } else {
        const status = data.deliveryStatus;
        if (!NEXT[current].includes(status)) {
          throw new BadRequestException(
            `Cannot move from ${current} to ${status}`,
          );
        }
        if (status === 'PICKED_UP' && !order.driverId) {
          throw new BadRequestException('Assign a driver first');
        }
      }
      return tx.order.update({
        where: { id: orderId },
        data,
        include: ORDER_INCLUDE,
      });
    });
    this.realtime.emitToBranch(branchId, 'order.updated', { id: orderId });
    void this.webhooks.emitForBranch(branchId, 'delivery.updated', {
      orderId,
      orderNumber: updated.orderNumber,
      status: updated.deliveryStatus,
      driver: updated.driver?.name ?? null,
      address: updated.deliveryAddress,
    });
    return updated;
  }
}
