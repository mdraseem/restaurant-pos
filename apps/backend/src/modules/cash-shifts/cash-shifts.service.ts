import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CashMovementDto,
  CloseCashShiftDto,
  OpenCashShiftDto,
} from '@nodedr-restaurant/types';
import { AuditService } from '../../audit/audit.service';
import { decimalToMinor } from '../orders/adjusted-financials';
import { PrismaService } from '../../prisma/prisma.service';
import { lockBranchRestaurantFinancialState } from '../../common/financial/restaurant-coordination';

const minorToDecimal = (minor: number) =>
  `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
const decimalMinor = (value: { toString(): string } | null | undefined) =>
  decimalToMinor(value?.toString() ?? '0');

@Injectable()
export class CashShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async lockDrawer(
    tx: Prisma.TransactionClient,
    branchId: string,
    drawerId: string,
  ) {
    const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT "id" FROM "cash_drawers"
      WHERE "id" = ${drawerId} AND "branchId" = ${branchId} AND "isActive" = true
      FOR UPDATE
    `);
    if (!rows.length)
      throw new NotFoundException('Active cash drawer not found');
  }

  private async lockShift(
    tx: Prisma.TransactionClient,
    branchId: string,
    shiftId: string,
  ) {
    const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT "id" FROM "cash_shifts"
      WHERE "id" = ${shiftId} AND "branchId" = ${branchId}
      FOR UPDATE
    `);
    if (!rows.length) throw new NotFoundException('Cash shift not found');
  }

  async listDrawers(branchId: string) {
    const drawers = await this.prisma.cashDrawer.findMany({
      where: { branchId, isActive: true },
      include: { shifts: { take: 2, orderBy: { openedAt: 'desc' } } },
      orderBy: { name: 'asc' },
    });
    return drawers.map((drawer) => ({
      id: drawer.id,
      name: drawer.name,
      terminalLabel: drawer.terminalLabel,
      activeShift: drawer.shifts.find((shift) => shift.status === 'OPEN')
        ? this.presentShift(
            drawer.shifts.find((shift) => shift.status === 'OPEN')!,
          )
        : null,
      recentClosedShift: drawer.shifts.find(
        (shift) => shift.status === 'CLOSED',
      )
        ? this.presentShift(
            drawer.shifts.find((shift) => shift.status === 'CLOSED')!,
          )
        : null,
    }));
  }

  async createDrawer(
    branchId: string,
    dto: { name: string; terminalLabel?: string },
  ) {
    return this.prisma.cashDrawer.create({
      data: { branchId, name: dto.name, terminalLabel: dto.terminalLabel },
    });
  }

  async open(branchId: string, userId: string, dto: OpenCashShiftDto) {
    return this.prisma.$transaction(async (tx) => {
      await lockBranchRestaurantFinancialState(tx, branchId);
      await this.lockDrawer(tx, branchId, dto.drawerId);
      const existing = await tx.cashShift.findFirst({
        where: { drawerId: dto.drawerId, status: 'OPEN' },
      });
      if (existing)
        throw new ConflictException(
          'This cash drawer already has an active shift',
        );
      const shift = await tx.cashShift.create({
        data: {
          branchId,
          drawerId: dto.drawerId,
          openingFloat: dto.openingFloat,
          openedById: userId,
        },
      });
      await this.audit.record(
        {
          userId,
          action: 'cash_shift.opened',
          entity: 'CashShift',
          entityId: shift.id,
          metadata: {
            branchId,
            drawerId: dto.drawerId,
            openingFloat: dto.openingFloat,
          },
        },
        tx,
      );
      return this.presentShift(shift);
    });
  }

  /** Called by the locked checkout transaction; no nested transaction. */
  async requireActiveForCashPayment(
    tx: Prisma.TransactionClient,
    branchId: string,
    drawerId: string | undefined,
  ) {
    if (!drawerId)
      throw new BadRequestException(
        'Cash payments require an active selected cash drawer',
      );
    await this.lockDrawer(tx, branchId, drawerId);
    const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT "id" FROM "cash_shifts"
      WHERE "drawerId" = ${drawerId} AND "branchId" = ${branchId} AND "status" = 'OPEN'
      FOR UPDATE
    `);
    if (!rows.length)
      throw new ConflictException(
        'Open a cash shift for the selected drawer before taking cash',
      );
    return rows[0].id;
  }

  async addMovement(
    branchId: string,
    shiftId: string,
    userId: string,
    dto: CashMovementDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await lockBranchRestaurantFinancialState(tx, branchId);
      await this.lockShift(tx, branchId, shiftId);
      const shift = await tx.cashShift.findUniqueOrThrow({
        where: { id: shiftId },
      });
      if (shift.status !== 'OPEN')
        throw new ConflictException(
          'Cash movements cannot be posted to a closed shift',
        );
      const existing = await tx.cashMovement.findUnique({
        where: {
          cashShiftId_requestId: {
            cashShiftId: shiftId,
            requestId: dto.requestId,
          },
        },
      });
      if (existing) return existing;
      const movement = await tx.cashMovement.create({
        data: {
          branchId,
          cashShiftId: shiftId,
          type: dto.type,
          amount: dto.amount,
          reason: dto.reason,
          requestId: dto.requestId,
          createdById: userId,
        },
      });
      await this.audit.record(
        {
          userId,
          action: 'cash_movement.created',
          entity: 'CashMovement',
          entityId: movement.id,
          metadata: {
            branchId,
            shiftId,
            type: dto.type,
            amount: dto.amount,
            reason: dto.reason,
          },
        },
        tx,
      );
      return movement;
    });
  }

  async detail(branchId: string, shiftId: string) {
    const shift = await this.prisma.cashShift.findFirst({
      where: { id: shiftId, branchId },
      include: {
        drawer: true,
        movements: { orderBy: { createdAt: 'desc' } },
        payments: true,
        refunds: true,
      },
    });
    if (!shift) throw new NotFoundException('Cash shift not found');
    return {
      ...this.presentShift(shift),
      drawer: {
        id: shift.drawer.id,
        name: shift.drawer.name,
        terminalLabel: shift.drawer.terminalLabel,
      },
      movements: shift.movements.map((movement) => ({
        ...movement,
        amount: movement.amount.toString(),
      })),
      reconciliation: this.reconcile(shift),
    };
  }

  async close(
    branchId: string,
    shiftId: string,
    userId: string,
    dto: CloseCashShiftDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await lockBranchRestaurantFinancialState(tx, branchId);
      const candidate = await tx.cashShift.findFirst({
        where: { id: shiftId, branchId },
        select: { drawerId: true },
      });
      if (!candidate) throw new NotFoundException('Cash shift not found');
      // Checkout takes Order → Drawer → Shift. Closing does not touch an
      // order, so Drawer → Shift is its compatible suffix and waits for any
      // in-flight cash checkout before calculating the immutable close.
      await this.lockDrawer(tx, branchId, candidate.drawerId);
      await this.lockShift(tx, branchId, shiftId);
      const shift = await tx.cashShift.findUniqueOrThrow({
        where: { id: shiftId },
        include: { payments: true, refunds: true, movements: true },
      });
      if (shift.status !== 'OPEN')
        throw new ConflictException('This cash shift is already closed');
      const totals = this.reconcile(shift);
      const countedMinor = decimalToMinor(String(dto.countedCash));
      const varianceMinor = countedMinor - totals.expectedMinor;
      const snapshot = { version: 1, ...totals, countedMinor, varianceMinor };
      const closed = await tx.cashShift.update({
        where: { id: shiftId },
        data: {
          status: 'CLOSED',
          closedAt: new Date(),
          closedById: userId,
          countedCash: minorToDecimal(countedMinor),
          expectedCash: minorToDecimal(totals.expectedMinor),
          variance: `${varianceMinor < 0 ? '-' : ''}${minorToDecimal(Math.abs(varianceMinor))}`,
          closingSnapshot: snapshot,
        },
      });
      await this.audit.record(
        {
          userId,
          action: 'cash_shift.closed',
          entity: 'CashShift',
          entityId: shiftId,
          metadata: { branchId, snapshot },
        },
        tx,
      );
      return { ...this.presentShift(closed), reconciliation: snapshot };
    });
  }

  private reconcile(shift: {
    openingFloat: { toString(): string };
    payments: {
      amount: { toString(): string };
      tendered: { toString(): string } | null;
      changeGiven: { toString(): string } | null;
    }[];
    refunds: { amount: { toString(): string } }[];
    movements: { type: string; amount: { toString(): string } }[];
  }) {
    const cashReceivedMinor = shift.payments.reduce(
      (sum, payment) => sum + decimalMinor(payment.tendered ?? payment.amount),
      0,
    );
    const changeGivenMinor = shift.payments.reduce(
      (sum, payment) => sum + decimalMinor(payment.changeGiven),
      0,
    );
    const refundsMinor = shift.refunds.reduce(
      (sum, refund) => sum + decimalMinor(refund.amount),
      0,
    );
    const movementMinor = (type: string) =>
      shift.movements
        .filter((movement) => movement.type === type)
        .reduce((sum, movement) => sum + decimalMinor(movement.amount), 0);
    const paidInMinor = movementMinor('PAID_IN');
    const paidOutMinor = movementMinor('PAID_OUT');
    const cashDropMinor = movementMinor('CASH_DROP');
    const openingFloatMinor = decimalMinor(shift.openingFloat);
    return {
      openingFloatMinor,
      cashReceivedMinor,
      changeGivenMinor,
      refundsMinor,
      paidInMinor,
      paidOutMinor,
      cashDropMinor,
      expectedMinor:
        openingFloatMinor +
        cashReceivedMinor -
        changeGivenMinor -
        refundsMinor +
        paidInMinor -
        paidOutMinor -
        cashDropMinor,
    };
  }

  private presentShift(shift: {
    id: string;
    drawerId: string;
    branchId: string;
    status: string;
    openingFloat: { toString(): string };
    openedAt: Date;
    closedAt?: Date | null;
    countedCash?: { toString(): string } | null;
    expectedCash?: { toString(): string } | null;
    variance?: { toString(): string } | null;
  }) {
    return {
      id: shift.id,
      branchId: shift.branchId,
      drawerId: shift.drawerId,
      status: shift.status,
      openingFloat: shift.openingFloat.toString(),
      openedAt: shift.openedAt,
      closedAt: shift.closedAt ?? null,
      countedCash: shift.countedCash?.toString() ?? null,
      expectedCash: shift.expectedCash?.toString() ?? null,
      variance: shift.variance?.toString() ?? null,
    };
  }
}
