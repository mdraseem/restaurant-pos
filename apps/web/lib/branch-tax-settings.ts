import {
  countryTaxRules,
  type BranchSettingsDto,
  type TaxMode,
  type TaxRegime,
} from "@nodedr-restaurant/types";

export interface SavedBranchTax {
  country: string;
  taxRegime: TaxRegime;
  taxMode: TaxMode;
  taxLabel: string | null;
  taxId: string | null;
  gstNumber: string | null;
  defaultTaxRatePercent?: string | number | null;
}

export interface BranchTaxDraft {
  country: string;
  taxMode: TaxMode;
  taxLabel: string;
  taxId: string;
  taxRate: string;
}

const rateText = (rate: number | string | null | undefined) => (rate == null ? "" : String(Number(rate)));

// India's number used to live in its own field, which receipts still fall back to.
export function savedTaxId(branch: SavedBranchTax): string {
  return branch.taxId || (branch.country === "IN" ? branch.gstNumber : null) || "";
}

export function savedBranchTaxDraft(branch: SavedBranchTax): BranchTaxDraft {
  return {
    country: branch.country,
    taxMode: branch.taxMode,
    taxLabel: branch.taxLabel ?? "",
    taxId: savedTaxId(branch),
    taxRate: rateText(branch.defaultTaxRatePercent ?? countryTaxRules(branch.country).rate),
  };
}

/** The country's usual settings; the saved draft again when it is the saved country. */
export function branchTaxDraftForCountry(branch: SavedBranchTax, country: string): BranchTaxDraft {
  if (country === branch.country) return savedBranchTaxDraft(branch);
  const rules = countryTaxRules(country);
  return { country, taxMode: rules.defaultMode, taxLabel: "", taxId: "", taxRate: rateText(rules.rate) };
}

// New branches start on India's settings. Saving India on purpose writes
// gstNumber (possibly ""), so null here means nobody has chosen yet.
function neverConfigured(branch: SavedBranchTax): boolean {
  return (
    branch.country === "IN" &&
    branch.taxRegime === "INDIA_GST" &&
    branch.taxMode === "INCLUSIVE" &&
    !branch.taxLabel &&
    !branch.taxId &&
    branch.gstNumber === null
  );
}

/** What the form opens with: the restaurant's country until the branch has its own choice. */
export function initialBranchTaxDraft(branch: SavedBranchTax, restaurantCountry: string | null): BranchTaxDraft {
  return branchTaxDraftForCountry(
    branch,
    restaurantCountry && neverConfigured(branch) ? restaurantCountry : branch.country,
  );
}

export function branchTaxPayload(draft: BranchTaxDraft): BranchSettingsDto {
  const rules = countryTaxRules(draft.country);
  const taxId = draft.country === "IN" ? draft.taxId.trim().toUpperCase() : draft.taxId.trim();
  const rate = draft.taxRate.trim() === "" ? null : Number(draft.taxRate);
  return {
    country: draft.country,
    taxRegime: rules.regime,
    taxMode: draft.taxMode,
    taxLabel: draft.taxLabel.trim() || null,
    taxId: taxId || null,
    defaultTaxRatePercent: rate === rules.rate ? null : rate,
    // Kept in step, or a cleared GSTIN would come back through the fallback.
    ...(draft.country === "IN" ? { gstNumber: taxId } : {}),
  };
}

/** Rate a new menu item starts with; empty when the owner has to supply it. */
export function newItemTaxRate(
  branch: Pick<SavedBranchTax, "country" | "defaultTaxRatePercent"> & { financialProfile?: { country: string } | null },
): string {
  if (branch.financialProfile) return rateText(countryTaxRules(branch.financialProfile.country).rate);
  return rateText(branch.defaultTaxRatePercent ?? countryTaxRules(branch.country).rate);
}
