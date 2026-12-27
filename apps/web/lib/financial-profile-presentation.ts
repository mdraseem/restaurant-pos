import { taxProfileCreateSchema, type BranchSettingsDto, type TaxProfileCreateDto } from "@nodedr-restaurant/types";

export const CONFIGURABLE_TAX_REGIMES = [
  "AU_GST",
  "INDIA_GST",
  "US_SALES_TAX",
  "EU_VAT",
  "ES_IVA",
] as const;

export type ConfigurableTaxRegime = (typeof CONFIGURABLE_TAX_REGIMES)[number];
type FinancialProfileConfiguration = Omit<TaxProfileCreateDto, "expectedRevision" | "operationId" | "taxRegime"> & {
  taxRegime: string;
};
type ComparableValue = string | number | boolean | null;

export interface FinancialProfileChange {
  field: string;
  previousValue: string | null;
  proposedValue: string;
}

export interface FinancialProfileDraft {
  branchId: string;
  country: string;
  currency: string;
  locale: string;
  timezone: string;
  taxRegime: ConfigurableTaxRegime;
  taxMode: "INCLUSIVE" | "EXCLUSIVE";
  taxRegistered: boolean;
  taxIdentifierType: "ABN" | "GSTIN" | "OTHER" | "";
  taxIdentifier: string;
  supplierLegalName: string;
  supplierTradingName: string;
  standardTaxRate: string;
  issuancePolicy: "ON_SUPPLY" | "ON_FINAL_SETTLEMENT" | "MANUAL_AUTHORIZED";
  cashRoundingEnabled: boolean;
  cashRoundingIncrement: string;
}

export interface ExistingFinancialProfile {
  country: string;
  currency: string;
  locale: string;
  timezone: string;
  taxRegime: string;
  taxMode: "INCLUSIVE" | "EXCLUSIVE";
  taxRegistered: boolean;
  taxIdentifierType: "ABN" | "GSTIN" | "OTHER" | null;
  taxIdentifier: string | null;
  supplierLegalName: string | null;
  supplierTradingName: string | null;
  standardTaxRate: string | number | null;
  issuancePolicy: "ON_SUPPLY" | "ON_FINAL_SETTLEMENT" | "MANUAL_AUTHORIZED";
  cashRoundingEnabled: boolean;
  cashRoundingIncrement: string | number | null;
}

export type LegacyTaxEligibility = "EDITABLE" | "ACTIVE_PROFILE" | "LOADING" | "REFRESHING" | "UNAVAILABLE" | "CREATION_PENDING" | "UNRESOLVED_OPERATION" | "REFRESH_REQUIRED";

const LEGACY_FINANCIAL_FIELDS = ["gstNumber", "country", "taxRegime", "taxMode", "taxLabel", "taxId", "defaultTaxRatePercent"] as const;

export function authoritativeCurrency(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  return value.trim().toUpperCase();
}

export function reconcileFinancialProfileDraftCurrency(
  draft: FinancialProfileDraft,
  persistedCurrency: unknown,
): FinancialProfileDraft {
  return { ...draft, currency: authoritativeCurrency(persistedCurrency) ?? "" };
}

export function legacyTaxEligibility({
  querySuccess,
  queryError,
  queryFetching,
  hasActiveProfile,
  creationPending,
  unresolvedOperation,
  refreshRequired,
}: {
  querySuccess: boolean;
  queryError: boolean;
  queryFetching: boolean;
  hasActiveProfile: boolean;
  creationPending: boolean;
  unresolvedOperation: boolean;
  refreshRequired: boolean;
}): LegacyTaxEligibility {
  if (creationPending) return "CREATION_PENDING";
  if (unresolvedOperation) return "UNRESOLVED_OPERATION";
  if (refreshRequired) return "REFRESH_REQUIRED";
  if (queryError) return "UNAVAILABLE";
  if (queryFetching && querySuccess) return "REFRESHING";
  if (!querySuccess) return "LOADING";
  if (hasActiveProfile) return "ACTIVE_PROFILE";
  return "EDITABLE";
}

export function branchSettingsUpdatePayload(
  payload: BranchSettingsDto,
  mayEditLegacyTax: boolean,
): BranchSettingsDto {
  if (mayEditLegacyTax) return payload;
  const permittedSettings = { ...payload };
  for (const field of LEGACY_FINANCIAL_FIELDS) delete permittedSettings[field];
  return permittedSettings;
}

export function issuancePolicyLabel(
  policy: ExistingFinancialProfile["issuancePolicy"],
): string {
  switch (policy) {
    case "ON_FINAL_SETTLEMENT":
      return "On final settlement";
    case "ON_SUPPLY":
      return "On supply (workflow not currently supported)";
    case "MANUAL_AUTHORIZED":
      return "Manual authorized (workflow not currently supported)";
  }
}

function suggestedCountry(currency: string, defaultCountry: string | null): string {
  if (defaultCountry) return defaultCountry;
  if (currency === "AUD") return "AU";
  if (currency === "INR") return "IN";
  return "";
}

function suggestedLocale(country: string): string {
  if (country === "AU") return "en-AU";
  if (country === "IN") return "en-IN";
  return country ? `en-${country}` : "";
}

function configurableRegime(value: string): ConfigurableTaxRegime {
  return CONFIGURABLE_TAX_REGIMES.includes(value as ConfigurableTaxRegime)
    ? (value as ConfigurableTaxRegime)
    : "INDIA_GST";
}

export function createFinancialProfileDraft({
  branchId,
  restaurantCurrency,
  restaurantCountry,
  restaurantTimezone,
  activeProfile,
}: {
  branchId: string;
  restaurantCurrency: string;
  restaurantCountry: string | null;
  restaurantTimezone: string;
  activeProfile: ExistingFinancialProfile | null;
}): FinancialProfileDraft {
  const savedCurrency = authoritativeCurrency(restaurantCurrency) ?? "";
  const country = activeProfile?.country ?? suggestedCountry(savedCurrency, restaurantCountry);
  const taxRegime = activeProfile
    ? configurableRegime(activeProfile.taxRegime)
    : country === "AU"
      ? "AU_GST"
      : "INDIA_GST";

  return {
    branchId,
    country,
    currency: savedCurrency,
    locale: activeProfile?.locale ?? suggestedLocale(country),
    timezone: activeProfile?.timezone ?? restaurantTimezone,
    taxRegime,
    taxMode: activeProfile?.taxMode ?? "INCLUSIVE",
    taxRegistered: activeProfile?.taxRegistered ?? false,
    taxIdentifierType: activeProfile?.taxIdentifierType ?? "",
    taxIdentifier: activeProfile?.taxIdentifier ?? "",
    supplierLegalName: activeProfile?.supplierLegalName ?? "",
    supplierTradingName: activeProfile?.supplierTradingName ?? "",
    standardTaxRate:
      activeProfile?.standardTaxRate === null || activeProfile?.standardTaxRate === undefined
        ? country === "AU"
          ? "10"
          : ""
        : String(activeProfile.standardTaxRate),
    issuancePolicy: activeProfile?.issuancePolicy ?? "ON_FINAL_SETTLEMENT",
    cashRoundingEnabled: activeProfile?.cashRoundingEnabled ?? false,
    cashRoundingIncrement:
      activeProfile?.cashRoundingIncrement === null || activeProfile?.cashRoundingIncrement === undefined
        ? ""
        : String(activeProfile.cashRoundingIncrement),
  };
}

export function financialProfileDraftIssues(draft: FinancialProfileDraft): string[] {
  const configuration = normalizedFinancialProfileConfiguration(draft);
  const parsed = taxProfileCreateSchema.safeParse({
    ...configuration,
    expectedRevision: 0,
    operationId: "a121a00f-512f-4967-a78d-9f3e060ec62f",
  });
  const issues = parsed.success
    ? []
    : parsed.error.issues.map((issue) => issue.message);

  const country = draft.country.trim().toUpperCase();
  const currency = draft.currency.trim().toUpperCase();
  if (country === "AU" && currency !== "AUD") {
    issues.push("Australian profiles require the saved restaurant currency AUD.");
  }
  if (country === "IN" && currency !== "INR") {
    issues.push("Indian profiles require the saved restaurant currency INR.");
  }
  issues.push(...financialProfileIssuanceIssues(draft));
  return [...new Set(issues)];
}

function financialProfileIssuanceIssues(draft: FinancialProfileDraft): string[] {
  const issues: string[] = [];
  if (draft.issuancePolicy !== "ON_FINAL_SETTLEMENT") {
    issues.push("Only final-settlement fiscal document issuance is currently supported.");
  }
  if (draft.issuancePolicy === "ON_FINAL_SETTLEMENT" && draft.taxMode === "EXCLUSIVE") {
    issues.push("Final-settlement fiscal documents currently require tax-inclusive pricing.");
  }
  return issues;
}

export function buildFinancialProfilePayload(draft: FinancialProfileDraft, expectedRevision: number, operationId: string): TaxProfileCreateDto {
  const issues = financialProfileDraftIssues(draft);
  if (issues.length > 0) {
    throw new Error(issues[0]);
  }

  const parsed = taxProfileCreateSchema.safeParse({
    ...normalizedFinancialProfileConfiguration(draft),
    expectedRevision,
    operationId,
  });
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid financial profile configuration.");
  return parsed.data;
}

export function financialProfileChanges(
  current: ExistingFinancialProfile | null,
  draft: FinancialProfileDraft,
): FinancialProfileChange[] {
  const proposed = normalizedFinancialProfileConfiguration(draft);
  const previous = current ? normalizeExistingFinancialProfile(current) : null;
  return PROFILE_FIELD_LABELS.flatMap(([key, field]) => {
    const proposedValue = proposed[key] as ComparableValue;
    const previousValue = previous?.[key] ?? null;
    if (previous && Object.is(previousValue, proposedValue)) return [];
    return [{
      field,
      previousValue: previous ? formatProfileValue(key, previousValue) : null,
      proposedValue: formatProfileValue(key, proposedValue),
    }];
  });
}

const PROFILE_FIELD_LABELS: Array<[keyof FinancialProfileConfiguration, string]> = [
  ["country", "Country"],
  ["currency", "Currency"],
  ["locale", "Locale"],
  ["timezone", "Timezone"],
  ["taxRegime", "Tax regime"],
  ["taxMode", "Tax mode"],
  ["taxRegistered", "Tax registration"],
  ["taxIdentifierType", "Tax identifier type"],
  ["taxIdentifier", "Tax identifier"],
  ["supplierLegalName", "Supplier legal name"],
  ["supplierTradingName", "Supplier trading name"],
  ["standardTaxRate", "Standard tax rate"],
  ["issuancePolicy", "Fiscal issuance policy"],
  ["cashRoundingEnabled", "Cash rounding"],
  ["cashRoundingIncrement", "Cash rounding increment"],
];

function optionalNumber(value: string): number | null {
  return value.trim() === "" ? null : Number(value.trim());
}

function optionalText(value: string): string | null {
  return value.trim() || null;
}

function normalizedFinancialProfileConfiguration(
  draft: FinancialProfileDraft,
): FinancialProfileConfiguration {
  return {
    country: draft.country.trim().toUpperCase(),
    currency: draft.currency.trim().toUpperCase(),
    locale: draft.locale.trim(),
    timezone: draft.timezone.trim(),
    taxRegime: draft.taxRegime,
    taxMode: draft.taxMode,
    taxRegistered: draft.taxRegistered,
    taxIdentifierType: draft.taxIdentifierType || null,
    taxIdentifier: optionalText(draft.taxIdentifier),
    supplierLegalName: optionalText(draft.supplierLegalName),
    supplierTradingName: optionalText(draft.supplierTradingName),
    standardTaxRate: optionalNumber(draft.standardTaxRate),
    issuancePolicy: draft.issuancePolicy,
    cashRoundingEnabled: draft.cashRoundingEnabled,
    cashRoundingIncrement: draft.cashRoundingEnabled
      ? optionalNumber(draft.cashRoundingIncrement)
      : null,
  };
}

function normalizeExistingFinancialProfile(
  profile: ExistingFinancialProfile,
): FinancialProfileConfiguration {
  return {
    country: profile.country.trim().toUpperCase(),
    currency: profile.currency.trim().toUpperCase(),
    locale: profile.locale.trim(),
    timezone: profile.timezone.trim(),
    taxRegime: profile.taxRegime,
    taxMode: profile.taxMode,
    taxRegistered: profile.taxRegistered,
    taxIdentifierType: profile.taxIdentifierType ?? null,
    taxIdentifier: optionalText(profile.taxIdentifier ?? ""),
    supplierLegalName: optionalText(profile.supplierLegalName ?? ""),
    supplierTradingName: optionalText(profile.supplierTradingName ?? ""),
    standardTaxRate: profile.standardTaxRate == null ? null : Number(profile.standardTaxRate),
    issuancePolicy: profile.issuancePolicy,
    cashRoundingEnabled: profile.cashRoundingEnabled,
    cashRoundingIncrement: profile.cashRoundingIncrement == null
      ? null
      : Number(profile.cashRoundingIncrement),
  };
}

function formatProfileValue(key: keyof FinancialProfileConfiguration, value: ComparableValue): string {
  if (value === null) return "Not set";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (key === "taxMode") return value === "INCLUSIVE" ? "Tax-inclusive" : "Tax-exclusive";
  if (key === "issuancePolicy") return issuancePolicyLabel(value as ExistingFinancialProfile["issuancePolicy"]);
  if (key === "taxRegime") {
    const labels: Record<string, string> = {
      AU_GST: "Australian GST",
      INDIA_GST: "India GST",
      US_SALES_TAX: "US sales tax",
      EU_VAT: "EU VAT",
      ES_IVA: "Spain IVA",
      CUSTOM: "Custom",
    };
    return labels[String(value)] ?? String(value);
  }
  return String(value);
}

export function canSubmitFinancialProfile({
  draftBranchId,
  activeBranchId,
  isPending,
  issues,
}: {
  draftBranchId: string;
  activeBranchId: string | null;
  isPending: boolean;
  issues: readonly string[];
}): boolean {
  return draftBranchId === activeBranchId && !isPending && issues.length === 0;
}
