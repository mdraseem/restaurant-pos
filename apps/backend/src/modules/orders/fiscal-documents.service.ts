import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  calculateAdjustedFinancials,
  decimalToMinor,
} from './adjusted-financials';

const minorToDecimal = (minor: number) => {
  if (!Number.isSafeInteger(minor) || minor < 0)
    throw new Error('Fiscal amount must be a non-negative safe integer');
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
};

@Injectable()
export class FiscalDocumentsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Issues the immutable primary-sale record for a final settlement. The
   * caller owns the surrounding checkout transaction and has already locked
   * the order, so this method deliberately starts no nested transaction.
   * Legacy orders without a captured financial context remain supported but
   * cannot safely receive a reconstructed fiscal snapshot.
   */
  async issueFinalSettlement(
    tx: Prisma.TransactionClient,
    branchId: string,
    orderId: string,
  ) {
    const issueRequestId = `final-settlement:v1:${orderId}`;
    const existing = await tx.fiscalDocument.findUnique({
      where: { issueRequestId },
      select: { id: true },
    });
    if (existing) return existing;

    const order = await tx.order.findFirstOrThrow({
      where: { id: orderId, branchId },
      include: {
        items: true,
        payments: true,
        adjustments: { where: { status: 'ACTIVE', type: 'DISCOUNT' } },
        financialContext: { include: { taxProfileVersion: true } },
        branch: { include: { restaurant: { select: { name: true } } } },
      },
    });
    if (order.status !== 'PAID')
      throw new ConflictException('Fiscal documents require a settled order');
    if (!order.financialContext) return null;

    const context = order.financialContext;
    const profile = context.taxProfileVersion;
    if (profile.issuancePolicy !== 'ON_FINAL_SETTLEMENT') return null;
    if (context.taxMode !== 'INCLUSIVE') {
      throw new ConflictException(
        'Final-settlement fiscal documents currently require a tax-inclusive financial context',
      );
    }

    const financials = calculateAdjustedFinancials({
      taxMode: context.taxMode,
      currency: context.currency,
      financialContextId: context.id,
      lines: order.items.map((item) => ({
        orderItemId: item.id,
        lineTotal: item.lineTotal.toString(),
        taxRateBasisPoints: Math.round(Number(item.taxRateSnapshot) * 100),
      })),
      snapshots: order.adjustments.map(
        (adjustment) => adjustment.allocationSnapshot as never,
      ),
    });

    // The current financial-document foundation has immutable allocations for
    // persisted adjustments only. Refuse to create a misleading line snapshot
    // if a legacy discount, loyalty redemption, tip, or delivery adjustment
    // would make header and line totals disagree.
    const storedSubtotalMinor = decimalToMinor(order.subtotal.toString());
    const storedDiscountMinor = decimalToMinor(order.discountAmount.toString());
    const storedTaxMinor = decimalToMinor(order.taxAmount.toString());
    const storedTotalMinor = decimalToMinor(order.totalAmount.toString());
    if (
      storedSubtotalMinor !== financials.originalGrossMinor ||
      storedDiscountMinor !== financials.discountMinor ||
      storedTaxMinor !== financials.taxMinor ||
      storedTotalMinor !== financials.payableMinor ||
      decimalToMinor(order.tipAmount.toString()) !== 0 ||
      decimalToMinor(order.deliveryFee.toString()) !== 0 ||
      decimalToMinor(order.loyaltyDiscountAmount.toString()) !== 0
    ) {
      throw new ConflictException(
        'The settled order cannot yet be represented by an immutable fiscal line snapshot',
      );
    }

    const lineById = new Map(order.items.map((item) => [item.id, item]));
    const created = await tx.fiscalDocument.create({
      data: {
        branchId,
        orderId,
        taxProfileVersionId: context.taxProfileVersionId,
        kind: 'PRIMARY_SALE',
        status: 'DRAFT',
        issueRequestId,
        currency: context.currency,
        locale: context.locale,
        timezone: context.timezone,
        taxRegime: context.taxRegime,
        subtotalAmount: minorToDecimal(financials.originalGrossMinor),
        discountAmount: minorToDecimal(financials.discountMinor),
        taxAmount: minorToDecimal(financials.taxMinor),
        totalAmount: minorToDecimal(financials.payableMinor),
        headerSnapshot: {
          version: 1,
          issuer: {
            restaurantName: order.branch.restaurant.name,
            branchName: order.branch.name,
            orderNumber: order.orderNumber,
          },
          financialContextId: context.id,
          profileSnapshot: context.profileSnapshot,
          originalGrossMinor: financials.originalGrossMinor,
          discountMinor: financials.discountMinor,
          payableMinor: financials.payableMinor,
          taxMinor: financials.taxMinor,
          adjustments: order.adjustments.map((adjustment) => ({
            id: adjustment.id,
            allocationSnapshot: adjustment.allocationSnapshot,
          })),
        },
        paymentSnapshot: {
          version: 1,
          payments: order.payments.map((payment) => ({
            id: payment.id,
            method: payment.method,
            amountMinor: decimalToMinor(payment.amount.toString()),
            tenderedMinor: payment.tendered
              ? decimalToMinor(payment.tendered.toString())
              : null,
            changeGivenMinor: payment.changeGiven
              ? decimalToMinor(payment.changeGiven.toString())
              : null,
          })),
        },
        lines: {
          create: financials.lines.map((line, index) => {
            const source = lineById.get(line.orderItemId);
            if (!source) throw new Error('Fiscal line source item is missing');
            return {
              lineNumber: index + 1,
              sourceOrderItemId: source.id,
              nameSnapshot: source.nameSnapshot,
              quantity: source.quantity,
              unitPrice: source.unitPriceSnapshot.toString(),
              taxTreatment:
                source.taxRateSnapshot.isZero() ? 'GST_FREE' : 'TAXABLE',
              taxRate: source.taxRateSnapshot.toString(),
              netAmount: minorToDecimal(line.payableMinor - line.taxMinor),
              taxAmount: minorToDecimal(line.taxMinor),
              grossAmount: minorToDecimal(line.payableMinor),
              adjustmentSnapshot: {
                version: 1,
                originalGrossMinor: line.originalGrossMinor,
                discountMinor: line.discountMinor,
                payableGrossMinor: line.payableMinor,
                taxMinor: line.taxMinor,
              },
            };
          }),
        },
      },
      select: { id: true },
    });
    await tx.fiscalDocument.update({
      where: { id: created.id },
      data: { status: 'ISSUED', issuedAt: new Date() },
    });
    return created;
  }

  async listForOrder(branchId: string, orderId: string) {
    const order = await this.requireOrder(branchId, orderId);
    const documents = await this.prisma.fiscalDocument.findMany({
      where: { branchId, orderId: order.id },
      orderBy: { createdAt: 'asc' },
    });
    return documents.map((document) => this.present(document));
  }

  async getForOrder(branchId: string, orderId: string, documentId: string) {
    await this.requireOrder(branchId, orderId);
    const document = await this.prisma.fiscalDocument.findFirst({
      where: { id: documentId, branchId, orderId },
      include: {
        lines: { orderBy: { lineNumber: 'asc' } },
      },
    });
    if (!document) throw new NotFoundException('Fiscal document not found');
    return {
      ...this.present(document),
      lines: document.lines.map((line) => ({
        id: line.id,
        lineNumber: line.lineNumber,
        sourceOrderItemId: line.sourceOrderItemId,
        nameSnapshot: line.nameSnapshot,
        quantity: line.quantity.toString(),
        unitPrice: line.unitPrice.toString(),
        taxTreatment: line.taxTreatment,
        taxRate: line.taxRate.toString(),
        netAmount: line.netAmount.toString(),
        taxAmount: line.taxAmount.toString(),
        grossAmount: line.grossAmount.toString(),
        adjustmentSnapshot: line.adjustmentSnapshot,
      })),
    };
  }

  private async requireOrder(branchId: string, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, branchId },
      select: { id: true },
    });
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  private present(document: {
    id: string;
    orderId: string;
    kind: string;
    status: string;
    documentSeries: string | null;
    documentNumber: string | null;
    currency: string;
    locale: string;
    timezone: string;
    taxRegime: string;
    subtotalAmount: { toString(): string };
    discountAmount: { toString(): string };
    taxAmount: { toString(): string };
    totalAmount: { toString(): string };
    headerSnapshot: Prisma.JsonValue;
    paymentSnapshot: Prisma.JsonValue | null;
    issuedAt: Date | null;
    voidedAt: Date | null;
    createdAt: Date;
  }) {
    return {
      id: document.id,
      orderId: document.orderId,
      kind: document.kind,
      status: document.status,
      documentSeries: document.documentSeries,
      documentNumber: document.documentNumber,
      currency: document.currency,
      locale: document.locale,
      timezone: document.timezone,
      taxRegime: document.taxRegime,
      subtotalAmount: document.subtotalAmount.toString(),
      discountAmount: document.discountAmount.toString(),
      taxAmount: document.taxAmount.toString(),
      totalAmount: document.totalAmount.toString(),
      headerSnapshot: document.headerSnapshot,
      paymentSnapshot: document.paymentSnapshot,
      issuedAt: document.issuedAt,
      voidedAt: document.voidedAt,
      createdAt: document.createdAt,
    };
  }
}
