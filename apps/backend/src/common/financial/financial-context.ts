import {
  TAX_PROFILE_REGIMES,
  TAX_REGIMES,
  TAX_MODES,
} from '@nodedr-restaurant/types';

type DecimalLike = number | string | { toString(): string } | null | undefined;

export interface LegacyBranchFinancialContextInput {
  country: string | null | undefined;
  currency: string | null | undefined;
  locale?: string | null;
  timezone?: string | null;
  taxRegime: string | null | undefined;
  taxMode: string | null | undefined;
  taxId?: string | null;
  gstNumber?: string | null;
}

export interface ActiveFinancialProfileInput {
  country: string | null | undefined;
  currency: string | null | undefined;
  locale: string | null | undefined;
  timezone: string | null | undefined;
  taxRegime: string | null | undefined;
  taxMode: string | null | undefined;
  taxIdentifier?: string | null;
  standardTaxRate?: DecimalLike;
}

export interface OrderFinancialContextInput {
  currency: string | null | undefined;
  locale: string | null | undefined;
  timezone: string | null | undefined;
  taxRegime: string | null | undefined;
  taxMode: string | null | undefined;
  profileSnapshot: unknown;
}

export interface ResolvedFinancialContext {
  country: string;
  currency: string;
  locale: string;
  timezone: string;
  taxRegime: string;
  taxMode: 'INCLUSIVE' | 'EXCLUSIVE';
  taxIdentifier: string | null;
  standardTaxRate: number | null;
}

export type FinancialContextSource =
  | 'ACTIVE_PROFILE'
  | 'ORDER_FINANCIAL_CONTEXT'
  | 'LEGACY_BRANCH';

export type FinancialContextResolution =
  | {
      status: 'RESOLVED';
      source: FinancialContextSource;
      context: ResolvedFinancialContext;
    }
  | {
      status: 'INVALID';
      source: FinancialContextSource;
      reason: string;
    };

export interface NewOrderFinancialContextInput {
  activeProfile: ActiveFinancialProfileInput | null | undefined;
  legacyBranch: LegacyBranchFinancialContextInput;
}

export interface ExistingOrderFinancialContextInput {
  financialContext: OrderFinancialContextInput | null | undefined;
  legacyBranch: LegacyBranchFinancialContextInput;
}

/**
 * Resolves the one financial authority for a new transaction. A configured
 * active profile is never supplemented with legacy branch values.
 */
export function resolveNewOrderFinancialContext(
  input: NewOrderFinancialContextInput,
): FinancialContextResolution {
  if (input.activeProfile) {
    const context = fromActiveProfile(input.activeProfile);
    return context
      ? resolved('ACTIVE_PROFILE', context)
      : invalid('ACTIVE_PROFILE', 'Active financial profile is incomplete or invalid');
  }

  const context = fromLegacyBranch(input.legacyBranch);
  return context
    ? resolved('LEGACY_BRANCH', context)
    : invalid('LEGACY_BRANCH', 'Legacy branch financial context is incomplete or invalid');
}

/**
 * Resolves the one financial authority for an existing order. A persisted
 * context is never replaced by the branch's current active profile or legacy
 * values. Invalid persisted snapshots must be handled by the caller.
 */
export function resolveExistingOrderFinancialContext(
  input: ExistingOrderFinancialContextInput,
): FinancialContextResolution {
  if (input.financialContext) {
    const context = fromOrderFinancialContext(input.financialContext);
    return context
      ? resolved('ORDER_FINANCIAL_CONTEXT', context)
      : invalid(
          'ORDER_FINANCIAL_CONTEXT',
          'Persisted order financial context is incomplete or inconsistent',
        );
  }

  const context = fromLegacyBranch(input.legacyBranch);
  return context
    ? resolved('LEGACY_BRANCH', context)
    : invalid('LEGACY_BRANCH', 'Legacy branch financial context is incomplete or invalid');
}

function fromActiveProfile(
  profile: ActiveFinancialProfileInput,
): ResolvedFinancialContext | null {
  const standardTaxRate = decimalToNumber(profile.standardTaxRate);
  if (standardTaxRate === undefined) return null;

  return validContext({
    country: profile.country,
    currency: profile.currency,
    locale: profile.locale,
    timezone: profile.timezone,
    taxRegime: profile.taxRegime,
    taxMode: profile.taxMode,
    taxIdentifier: nullableText(profile.taxIdentifier),
    standardTaxRate,
  }, TAX_PROFILE_REGIMES);
}

function fromOrderFinancialContext(
  financialContext: OrderFinancialContextInput,
): ResolvedFinancialContext | null {
  const snapshot = financialContext.profileSnapshot;
  if (!isRecord(snapshot)) return null;

  const standardTaxRate = decimalToNumber(snapshot.standardTaxRate);
  if (standardTaxRate === undefined) return null;

  const context = validContext({
    country: snapshot.country,
    currency: financialContext.currency,
    locale: financialContext.locale,
    timezone: financialContext.timezone,
    taxRegime: financialContext.taxRegime,
    taxMode: financialContext.taxMode,
    taxIdentifier: nullableText(snapshot.taxIdentifier),
    standardTaxRate,
  }, TAX_PROFILE_REGIMES);
  if (!context) return null;

  return snapshot.currency === context.currency &&
    snapshot.locale === context.locale &&
    snapshot.timezone === context.timezone &&
    snapshot.taxRegime === context.taxRegime &&
    snapshot.taxMode === context.taxMode
    ? context
    : null;
}

function fromLegacyBranch(
  branch: LegacyBranchFinancialContextInput,
): ResolvedFinancialContext | null {
  const taxRegime = text(branch.taxRegime);
  if (!taxRegime) return null;

  return validContext({
    country: branch.country,
    currency: branch.currency,
    locale: branch.locale,
    timezone: branch.timezone,
    taxRegime,
    taxMode: branch.taxMode,
    taxIdentifier:
      taxRegime === 'INDIA_GST'
        ? nullableText(branch.taxId) ?? nullableText(branch.gstNumber)
        : nullableText(branch.taxId),
    standardTaxRate: null,
  }, TAX_REGIMES);
}

function validContext(
  value: {
    country: unknown;
    currency: unknown;
    locale: unknown;
    timezone: unknown;
    taxRegime: unknown;
    taxMode: unknown;
    taxIdentifier: string | null;
    standardTaxRate: number | null;
  },
  regimes: readonly string[],
): ResolvedFinancialContext | null {
  const country = text(value.country);
  const currency = text(value.currency);
  const locale = text(value.locale);
  const timezone = text(value.timezone);
  const taxRegime = text(value.taxRegime);
  const taxMode = text(value.taxMode);
  if (
    !country ||
    !currency ||
    !locale ||
    !timezone ||
    !taxRegime ||
    !taxMode ||
    !regimes.includes(taxRegime) ||
    !TAX_MODES.includes(taxMode as (typeof TAX_MODES)[number])
  ) {
    return null;
  }

  return {
    country,
    currency,
    locale,
    timezone,
    taxRegime,
    taxMode: taxMode as ResolvedFinancialContext['taxMode'],
    taxIdentifier: value.taxIdentifier,
    standardTaxRate: value.standardTaxRate,
  };
}

function resolved(
  source: FinancialContextSource,
  context: ResolvedFinancialContext,
): FinancialContextResolution {
  return { status: 'RESOLVED', source, context };
}

function invalid(
  source: FinancialContextSource,
  reason: string,
): FinancialContextResolution {
  return { status: 'INVALID', source, reason };
}

function decimalToNumber(value: unknown): number | null | undefined {
  if (value == null) return null;
  const numberValue = typeof value === 'number' ? value : Number(String(value));
  return Number.isFinite(numberValue) && numberValue >= 0 ? numberValue : undefined;
}

function nullableText(value: unknown): string | null {
  return text(value) ?? null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
