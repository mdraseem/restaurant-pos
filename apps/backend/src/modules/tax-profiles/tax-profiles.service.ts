import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import type { Prisma } from '@prisma/client';
import type { TaxProfileCreateDto } from '@nodedr-restaurant/types';
import { taxProfileCreateSchema } from '@nodedr-restaurant/types';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { lockRestaurantFinancialState } from '../../common/financial/restaurant-coordination';

// Ordered fields match persisted values; omitted optional values become null.
export function profilePayloadHash(dto: TaxProfileCreateDto): string {
  const values = [dto.expectedRevision, dto.country, dto.currency, dto.locale,
    dto.timezone, dto.taxRegime, dto.taxMode, dto.taxRegistered,
    dto.taxIdentifierType ?? null, dto.taxIdentifier?.replace(/\s/g, '') ?? null,
    dto.supplierLegalName ?? null, dto.supplierTradingName ?? null,
    dto.standardTaxRate ?? null, dto.issuancePolicy, dto.cashRoundingEnabled,
    dto.cashRoundingIncrement ?? null];
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

function presentProfile<T extends { createOperationId: string | null; createPayloadHash: string | null }>(profile: T) {
  const { createOperationId: _operationId, createPayloadHash: _payloadHash, ...result } = profile;
  return result;
}

function assertSupportedIssuance(profile: {
  issuancePolicy: string;
  taxMode: string;
}) {
  if (
    profile.issuancePolicy !== 'ON_FINAL_SETTLEMENT' ||
    profile.taxMode !== 'INCLUSIVE'
  ) {
    throw new BadRequestException({
      code: 'FINANCIAL_PROFILE_ISSUANCE_UNSUPPORTED',
      message:
        'This fiscal issuance policy and tax mode are not supported by the current application.',
    });
  }
}

@Injectable()
export class TaxProfilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getCurrent(branchId: string) {
    const profile = await this.prisma.branchTaxProfileVersion.findFirst({
      where: { branchId, retiredAt: null },
      orderBy: { version: 'desc' },
    });
    return profile ? presentProfile(profile) : null;
  }

  async getCurrentState(branchId: string) {
    return this.prisma.$transaction(async (tx) => {
    const branch = await tx.branch.findUnique({
      where: { id: branchId },
      select: { financialProfileRevision: true, taxProfileVersions: {
        where: { retiredAt: null }, orderBy: { version: 'desc' }, take: 1,
      } },
    });
    if (!branch) throw new NotFoundException('Branch not found');
    return { revision: branch.financialProfileRevision, profile: branch.taxProfileVersions[0] ? presentProfile(branch.taxProfileVersions[0]) : null };
    }, { isolationLevel: 'RepeatableRead' });
  }

  async list(branchId: string) {
    const profiles = await this.prisma.branchTaxProfileVersion.findMany({
      where: { branchId },
      orderBy: { version: 'desc' },
    });
    return profiles.map(presentProfile);
  }

  async prepareIntent(branchId: string, userId: string, generation: number, dto: TaxProfileCreateDto) {
    if (!Number.isSafeInteger(generation) || generation < 0) throw new BadRequestException('Invalid preparation generation');
    const normalized = taxProfileCreateSchema.parse(dto);
    const hash = profilePayloadHash(normalized);
    return this.prisma.$transaction(async (tx) => {
      const restaurantId = await this.lockRestaurantForBranch(tx, branchId);
      await this.lockBranch(tx, branchId);
      await this.assertBranchRestaurant(tx, branchId, restaurantId);
      const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId }, select: { financialIntentGeneration: true } });
      const existing = await tx.financialProfileCreationIntent.findUnique({ where: { branchId_operationId: { branchId, operationId: normalized.operationId } } });
      if (existing) {
        if (existing.initiatedByUserId !== userId || existing.payloadHash !== hash) throw new ConflictException({ code: 'FINANCIAL_PROFILE_OPERATION_CONFLICT', message: 'Operation identity is already in use.' });
        return { operationId: existing.operationId, status: existing.status };
      }
      if (branch.financialIntentGeneration !== generation) throw new ConflictException({ code: 'FINANCIAL_INTENT_GENERATION_CONFLICT', message: 'Review this configuration again.' });
      const unresolved = await tx.financialProfileCreationIntent.findFirst({ where: { branchId, status: 'PREPARED' }, select: { branchId: true } });
      if (unresolved) throw new ConflictException({ code: 'FINANCIAL_INTENT_EXISTS', message: 'A financial operation is awaiting resolution.' });
      await this.assertRevision(tx, branchId, normalized.expectedRevision);
      assertSupportedIssuance(normalized);
      await this.assertRestaurantCurrency(tx, branchId, normalized.currency);
      await tx.financialProfileCreationIntent.create({ data: { branchId, restaurantId, operationId: normalized.operationId, initiatedByUserId: userId, expectedRevision: normalized.expectedRevision, generation, payload: normalized, payloadHash: hash } });
      await this.audit.record({ userId, action: 'tax_profile.intent_prepared', entity: 'FinancialProfileCreationIntent', entityId: normalized.operationId, metadata: { branchId } }, tx);
      return { operationId: normalized.operationId, status: 'PREPARED' as const };
    });
  }

  async discoverIntent(branchId: string, userId: string) {
    const [branch, intent, completed] = await Promise.all([
      this.prisma.branch.findUniqueOrThrow({ where: { id: branchId }, select: { financialIntentGeneration: true } }),
      this.prisma.financialProfileCreationIntent.findFirst({ where: { branchId, status: 'PREPARED' }, select: { operationId: true, initiatedByUserId: true } }),
      this.prisma.financialProfileCreationIntent.findFirst({ where: { branchId, initiatedByUserId: userId, status: 'COMMITTED' }, orderBy: { resolvedAt: 'desc' }, select: { operationId: true, resultProfile: true } }),
    ]);
    return { generation: branch.financialIntentGeneration, unresolved: !!intent, operationId: intent?.initiatedByUserId === userId ? intent.operationId : null, committed: completed?.resultProfile ? { operationId: completed.operationId, profile: presentProfile(completed.resultProfile) } : null };
  }

  async reconcileEmptyIntent(branchId: string, userId: string, generation: number) {
    if (!Number.isSafeInteger(generation) || generation < 0 || generation >= 2147483647) throw new BadRequestException('Invalid preparation generation');
    return this.prisma.$transaction(async (tx) => {
      const restaurantId = await this.lockRestaurantForBranch(tx, branchId);
      await this.lockBranch(tx, branchId);
      await this.assertBranchRestaurant(tx, branchId, restaurantId);
      const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId }, select: { financialIntentGeneration: true } });
      if (branch.financialIntentGeneration !== generation) throw new ConflictException({ code: 'FINANCIAL_INTENT_GENERATION_CONFLICT', message: 'Refresh the recovery state.' });
      if (await tx.financialProfileCreationIntent.findFirst({ where: { branchId, status: 'PREPARED' }, select: { branchId: true } })) throw new ConflictException({ code: 'FINANCIAL_INTENT_EXISTS', message: 'A financial operation is awaiting resolution.' });
      await tx.branch.update({ where: { id: branchId }, data: { financialIntentGeneration: { increment: 1 } } });
      await this.audit.record({ userId, action: 'tax_profile.intent_reconciled', entity: 'Branch', entityId: branchId, metadata: { generation } }, tx);
      return { generation: generation + 1 };
    });
  }

  async cancelIntent(branchId: string, userId: string, operationId: string, ownerOverride = false) {
    return this.prisma.$transaction(async (tx) => {
      const restaurantId = await this.lockRestaurantForBranch(tx, branchId);
      await this.lockBranch(tx, branchId);
      await this.assertBranchRestaurant(tx, branchId, restaurantId);
      const intent = await tx.financialProfileCreationIntent.findUnique({ where: { branchId_operationId: { branchId, operationId } } });
      if (!intent) throw new NotFoundException('Intent not found');
      if (intent.initiatedByUserId !== userId) {
        if (!ownerOverride) throw new NotFoundException('Intent not found');
        const [actor, initiator] = await Promise.all([
          tx.user.findFirst({ where: { id: userId, restaurantId, isActive: true, role: { name: 'OWNER' }, branches: { some: { branchId } } }, select: { id: true } }),
          tx.user.findFirst({ where: { id: intent.initiatedByUserId, restaurantId, isActive: true, branches: { some: { branchId } } }, select: { id: true } }),
        ]);
        if (!actor || initiator) throw new NotFoundException('Intent not found');
      }
      if (intent.status !== 'PREPARED') return { status: intent.status };
      await tx.financialProfileCreationIntent.update({ where: { branchId_operationId: { branchId, operationId } }, data: { status: 'CANCELLED', resolvedAt: new Date(), resolutionCode: 'ADMIN_CANCELLED' } });
      await tx.branch.update({ where: { id: branchId }, data: { financialIntentGeneration: { increment: 1 } } });
      await this.audit.record({ userId, action: 'tax_profile.intent_cancelled', entity: 'FinancialProfileCreationIntent', entityId: operationId, metadata: { branchId, ownerOverride: intent.initiatedByUserId !== userId } }, tx);
      return { status: 'CANCELLED' as const };
    });
  }

  async executeIntent(branchId: string, userId: string, operationId: string) {
    const intent = await this.prisma.financialProfileCreationIntent.findUnique({ where: { branchId_operationId: { branchId, operationId } } });
    if (!intent || intent.initiatedByUserId !== userId || !intent.payload) throw new NotFoundException('Intent not found');
    const dto = taxProfileCreateSchema.parse(intent.payload);
    return this.createAndActivate(branchId, userId, dto);
  }

  async createAndActivate(
    branchId: string,
    userId: string,
    dto: TaxProfileCreateDto,
  ) {
    const payloadHash = profilePayloadHash(dto);
    return this.prisma.$transaction(async (tx) => {
      const restaurantId = await this.lockRestaurantForBranch(tx, branchId);
      await this.lockBranch(tx, branchId);
      await this.assertBranchRestaurant(tx, branchId, restaurantId);
      const replay = await tx.branchTaxProfileVersion.findUnique({ where: { branchId_createOperationId: { branchId, createOperationId: dto.operationId } } });
      if (replay) {
        if (replay.createPayloadHash !== payloadHash) throw new ConflictException({ code: 'FINANCIAL_PROFILE_OPERATION_CONFLICT', message: 'This operation ID was already used for a different request.' });
        return presentProfile(replay);
      }
      const intent = await tx.financialProfileCreationIntent.findUnique({ where: { branchId_operationId: { branchId, operationId: dto.operationId } } });
      if (!intent || intent.initiatedByUserId !== userId || intent.status !== 'PREPARED' || intent.payloadHash !== payloadHash) {
        throw new ConflictException({ code: 'FINANCIAL_INTENT_REQUIRED', message: 'A matching prepared operation is required.' });
      }
      const stored = taxProfileCreateSchema.parse(intent.payload);
      if (profilePayloadHash(stored) !== payloadHash) throw new ConflictException({ code: 'FINANCIAL_PROFILE_OPERATION_CONFLICT', message: 'The prepared operation differs from this request.' });
      await this.assertRevision(tx, branchId, dto.expectedRevision);
      this.assertRevisionCapacity(dto.expectedRevision);
      assertSupportedIssuance(dto);
      await this.assertRestaurantCurrency(tx, branchId, dto.currency);
      const [latest, current] = await Promise.all([
        tx.branchTaxProfileVersion.aggregate({
          where: { branchId },
          _max: { version: true },
        }),
        tx.branchTaxProfileVersion.findFirst({
          where: { branchId, retiredAt: null },
          select: { id: true, version: true },
        }),
      ]);
      const now = new Date();
      if (current) {
        await tx.branchTaxProfileVersion.update({
          where: { id: current.id },
          data: { retiredAt: now },
        });
      }
      const created = await tx.branchTaxProfileVersion.create({
        data: {
          branchId,
          createOperationId: dto.operationId,
          createPayloadHash: payloadHash,
          version: (latest._max.version ?? 0) + 1,
          country: dto.country,
          currency: dto.currency,
          locale: dto.locale,
          timezone: dto.timezone,
          taxRegime: dto.taxRegime,
          taxMode: dto.taxMode,
          taxRegistered: dto.taxRegistered,
          taxIdentifierType: dto.taxIdentifierType ?? null,
          taxIdentifier: dto.taxIdentifier?.replace(/\s/g, '') ?? null,
          supplierLegalName: dto.supplierLegalName ?? null,
          supplierTradingName: dto.supplierTradingName ?? null,
          standardTaxRate: dto.standardTaxRate ?? null,
          issuancePolicy: dto.issuancePolicy,
          cashRoundingEnabled: dto.cashRoundingEnabled,
          cashRoundingIncrement: dto.cashRoundingIncrement ?? null,
        },
      });
      await tx.branch.update({ where: { id: branchId }, data: { financialProfileRevision: { increment: 1 } } });
      await tx.financialProfileCreationIntent.update({ where: { branchId_operationId: { branchId, operationId: dto.operationId } }, data: { status: 'COMMITTED', resultProfileId: created.id, resolvedAt: now } });
      await this.audit.record(
        {
          userId,
          action: 'tax_profile.activated',
          entity: 'BranchTaxProfileVersion',
          entityId: created.id,
          metadata: this.auditMetadata(
            branchId,
            created.version,
            current?.version ?? null,
            created,
          ),
        },
        tx,
      );
      return presentProfile(created);
    });
  }

  async activate(branchId: string, version: number, userId: string, expectedRevision: number) {
    return this.prisma.$transaction(async (tx) => {
      const restaurantId = await this.lockRestaurantForBranch(tx, branchId);
      await this.lockBranch(tx, branchId);
      await this.assertBranchRestaurant(tx, branchId, restaurantId);
      await this.assertRevision(tx, branchId, expectedRevision);
      const target = await tx.branchTaxProfileVersion.findUnique({
        where: { branchId_version: { branchId, version } },
      });
      if (!target) throw new NotFoundException('Tax profile version not found');
      await this.assertRestaurantCurrency(tx, branchId, target.currency);
      if (!target.retiredAt) {
        return presentProfile(target);
      }
      if (await tx.financialProfileCreationIntent.findFirst({ where: { branchId, status: 'PREPARED' }, select: { branchId: true } })) {
        throw new ConflictException({ code: 'FINANCIAL_INTENT_EXISTS', message: 'Resolve the prepared financial operation first.' });
      }
      this.assertRevisionCapacity(expectedRevision);
      assertSupportedIssuance(target);
      const current = await tx.branchTaxProfileVersion.findFirst({
        where: { branchId, retiredAt: null },
        select: { id: true, version: true },
      });
      const now = new Date();
      if (current) {
        await tx.branchTaxProfileVersion.update({
          where: { id: current.id },
          data: { retiredAt: now },
        });
      }
      const activated = await tx.branchTaxProfileVersion.update({
        where: { id: target.id },
        data: { retiredAt: null },
      });
      await tx.branch.update({ where: { id: branchId }, data: { financialProfileRevision: { increment: 1 } } });
      await this.audit.record(
        {
          userId,
          action: 'tax_profile.activated',
          entity: 'BranchTaxProfileVersion',
          entityId: activated.id,
          metadata: this.auditMetadata(
            branchId,
            activated.version,
            current?.version ?? null,
            activated,
          ),
        },
        tx,
      );
      return presentProfile(activated);
    });
  }

  private async assertRevision(tx: Prisma.TransactionClient, branchId: string, expected: number) {
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId }, select: { financialProfileRevision: true } });
    if (branch.financialProfileRevision !== expected) throw new ConflictException({ code: 'FINANCIAL_PROFILE_REVISION_CONFLICT', message: 'The active financial profile has changed. Reload and review your configuration.' });
  }

  private assertRevisionCapacity(revision: number) {
    if (revision === 2147483647) throw new ConflictException({ code: 'FINANCIAL_PROFILE_REVISION_EXHAUSTED', message: 'Financial profile revision limit reached.' });
  }

  private async lockBranch(tx: Prisma.TransactionClient, branchId: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "branches" WHERE "id" = ${branchId} FOR UPDATE
    `;
    if (rows.length === 0) throw new NotFoundException('Branch not found');
  }

  private async lockRestaurantForBranch(
    tx: Prisma.TransactionClient,
    branchId: string,
  ) {
    const branch = await tx.branch.findUniqueOrThrow({
      where: { id: branchId },
      select: { restaurantId: true },
    });
    await lockRestaurantFinancialState(tx, branch.restaurantId, 'shared');
    return branch.restaurantId;
  }

  private async assertBranchRestaurant(
    tx: Prisma.TransactionClient,
    branchId: string,
    restaurantId: string,
  ) {
    const branch = await tx.branch.findUniqueOrThrow({
      where: { id: branchId },
      select: { restaurantId: true },
    });
    if (branch.restaurantId !== restaurantId) {
      throw new ConflictException(
        'Branch ownership changed. Retry the request.',
      );
    }
  }

  private async assertRestaurantCurrency(
    tx: Prisma.TransactionClient,
    branchId: string,
    currency: string,
  ) {
    const branch = await tx.branch.findUniqueOrThrow({
      where: { id: branchId },
      select: { restaurant: { select: { currency: true } } },
    });
    if (branch.restaurant.currency !== currency) {
      throw new BadRequestException(
        'A branch financial profile must use the restaurant currency',
      );
    }
  }

  private auditMetadata(
    branchId: string,
    version: number,
    previousVersion: number | null,
    profile: {
      country: string;
      currency: string;
      taxRegime: string;
      taxMode: string;
      taxRegistered: boolean;
      taxIdentifier: string | null;
      issuancePolicy: string;
      cashRoundingEnabled: boolean;
    },
  ) {
    return {
      branchId,
      version,
      previousVersion,
      country: profile.country,
      currency: profile.currency,
      taxRegime: profile.taxRegime,
      taxMode: profile.taxMode,
      taxRegistered: profile.taxRegistered,
      taxIdentifierLastFour: profile.taxIdentifier?.slice(-4) ?? null,
      issuancePolicy: profile.issuancePolicy,
      cashRoundingEnabled: profile.cashRoundingEnabled,
    };
  }
}
