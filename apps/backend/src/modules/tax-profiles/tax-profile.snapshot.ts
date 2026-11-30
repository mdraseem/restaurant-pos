import type { BranchTaxProfileVersion, Prisma } from '@prisma/client';

/**
 * A JSON-safe, immutable representation copied onto new orders. This does
 * not calculate tax or issue documents; it only preserves the configuration
 * chosen when the order was created.
 */
export function buildOrderFinancialProfileSnapshot(
  profile: BranchTaxProfileVersion,
): Prisma.InputJsonValue {
  return {
    schemaVersion: 1,
    profileVersionId: profile.id,
    version: profile.version,
    country: profile.country,
    currency: profile.currency,
    locale: profile.locale,
    timezone: profile.timezone,
    taxRegime: profile.taxRegime,
    taxMode: profile.taxMode,
    taxRegistered: profile.taxRegistered,
    taxIdentifierType: profile.taxIdentifierType,
    taxIdentifier: profile.taxIdentifier,
    supplierLegalName: profile.supplierLegalName,
    supplierTradingName: profile.supplierTradingName,
    standardTaxRate: profile.standardTaxRate?.toString() ?? null,
    issuancePolicy: profile.issuancePolicy,
    cashRoundingEnabled: profile.cashRoundingEnabled,
    cashRoundingIncrement: profile.cashRoundingIncrement?.toString() ?? null,
    effectiveAt: profile.effectiveAt.toISOString(),
  };
}
