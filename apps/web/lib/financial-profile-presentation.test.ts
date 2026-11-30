import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildFinancialProfilePayload,
  authoritativeCurrency,
  branchSettingsUpdatePayload,
  canSubmitFinancialProfile,
  createFinancialProfileDraft,
  financialProfileChanges,
  financialProfileDraftIssues,
  issuancePolicyLabel,
  legacyTaxEligibility,
  reconcileFinancialProfileDraftCurrency,
  type ExistingFinancialProfile,
} from "./financial-profile-presentation.ts";

const AU = { branchId: "au", restaurantCurrency: "AUD", restaurantCountry: "AU", restaurantTimezone: "Australia/Melbourne", activeProfile: null } as const;
const INDIA = { branchId: "in", restaurantCurrency: "INR", restaurantCountry: "IN", restaurantTimezone: "Asia/Kolkata", activeProfile: null } as const;
const operationId = "a121a00f-512f-4967-a78d-9f3e060ec62f";

test("builds an initial Australian profile from saved restaurant settings", () => {
  const draft = createFinancialProfileDraft(AU);
  assert.deepEqual(buildFinancialProfilePayload(draft, 0, operationId), {
    expectedRevision: 0, operationId,
    country: "AU", currency: "AUD", locale: "en-AU", timezone: "Australia/Melbourne",
    taxRegime: "AU_GST", taxMode: "INCLUSIVE", taxRegistered: false,
    taxIdentifierType: null, taxIdentifier: null, supplierLegalName: null, supplierTradingName: null,
    standardTaxRate: 10, issuancePolicy: "ON_FINAL_SETTLEMENT", cashRoundingEnabled: false,
    cashRoundingIncrement: null,
  });
});

test("builds an initial Indian profile from saved restaurant settings", () => {
  const draft = createFinancialProfileDraft(INDIA);
  const payload = buildFinancialProfilePayload(draft, 0, operationId);
  assert.equal(payload.country, "IN");
  assert.equal(payload.currency, "INR");
  assert.equal(payload.locale, "en-IN");
  assert.equal(payload.timezone, "Asia/Kolkata");
  assert.equal(payload.taxRegime, "INDIA_GST");
});

test("uses saved restaurant currency and rejects regional currency mismatches", () => {
  const draft = createFinancialProfileDraft(AU);
  assert.equal(draft.currency, "AUD");
  assert.deepEqual(financialProfileDraftIssues({ ...draft, currency: "INR" }), ["Australian profiles require the saved restaurant currency AUD."]);
});

test("allows Australia/Melbourne as an initial profile timezone", () => {
  const draft = createFinancialProfileDraft(AU);
  assert.equal(financialProfileDraftIssues(draft).length, 0);
  assert.equal(buildFinancialProfilePayload(draft, 0, operationId).timezone, "Australia/Melbourne");
});

test("requires a supported final-settlement tax mode and cash rounding increment", () => {
  const draft = createFinancialProfileDraft(AU);
  assert.deepEqual(
    financialProfileDraftIssues({ ...draft, taxMode: "EXCLUSIVE" }),
    ["Final-settlement fiscal documents currently require tax-inclusive pricing."],
  );
  assert.deepEqual(
    financialProfileDraftIssues({ ...draft, cashRoundingEnabled: true, cashRoundingIncrement: "0.10" }),
    ["Cash rounding uses a 0.05 increment"],
  );
});

test("allows final-settlement issuance for an inclusive profile", () => {
  const draft = createFinancialProfileDraft(AU);
  assert.equal(draft.issuancePolicy, "ON_FINAL_SETTLEMENT");
  assert.deepEqual(financialProfileDraftIssues(draft), []);
  assert.equal(buildFinancialProfilePayload(draft, 0, operationId).issuancePolicy, "ON_FINAL_SETTLEMENT");
});

for (const policy of ["ON_SUPPLY", "MANUAL_AUTHORIZED"] as const) {
  test(`rejects new ${policy} profile configurations`, () => {
    const draft = { ...createFinancialProfileDraft(AU), issuancePolicy: policy };
    assert.deepEqual(financialProfileDraftIssues(draft), [
      "Only final-settlement fiscal document issuance is currently supported.",
    ]);
    assert.throws(
      () => buildFinancialProfilePayload(draft, 0, operationId),
      /Only final-settlement fiscal document issuance is currently supported/,
    );
  });
}

test("payload construction cannot bypass the final-settlement inclusive-mode restriction", () => {
  const draft = { ...createFinancialProfileDraft(AU), taxMode: "EXCLUSIVE" as const };
  assert.throws(
    () => buildFinancialProfilePayload(draft, 0, operationId),
    /require tax-inclusive pricing/,
  );
});

test("existing unsupported issuance policies remain accurate and require explicit correction", () => {
  const current: ExistingFinancialProfile = {
    country: "AU", currency: "AUD", locale: "en-AU", timezone: "Australia/Melbourne",
    taxRegime: "AU_GST", taxMode: "INCLUSIVE", taxRegistered: false,
    taxIdentifierType: null, taxIdentifier: null, supplierLegalName: null, supplierTradingName: null,
    standardTaxRate: 10, issuancePolicy: "ON_SUPPLY", cashRoundingEnabled: false,
    cashRoundingIncrement: null,
  };
  const draft = createFinancialProfileDraft({ ...AU, activeProfile: current });
  assert.equal(draft.issuancePolicy, "ON_SUPPLY");
  assert.match(issuancePolicyLabel(current.issuancePolicy), /workflow not currently supported/);
  assert.match(issuancePolicyLabel("MANUAL_AUTHORIZED"), /workflow not currently supported/);
  assert.ok(financialProfileDraftIssues(draft).length > 0);
  assert.throws(() => buildFinancialProfilePayload(draft, 0, operationId));

  const card = readFileSync(new URL("../components/settings/financial-profile-card.tsx", import.meta.url), "utf8");
  assert.equal(card.match(/issuancePolicyLabel\(profile\.issuancePolicy\)/g)?.length, 2);
  assert.match(card, /value="ON_SUPPLY" disabled/);
  assert.match(card, /value="MANUAL_AUTHORIZED" disabled/);
});

test("existing CUSTOM profiles remain display-only", () => {
  const card = readFileSync(new URL("../components/settings/financial-profile-card.tsx", import.meta.url), "utf8");
  assert.match(card, /active\?\.taxRegime === "CUSTOM"/);
  assert.match(card, /Creating replacement CUSTOM profiles is not available/);
});

test("summarizes replacement changes without changing stored prices or tax rates", () => {
  const current: ExistingFinancialProfile = {
    country: "AU", currency: "AUD", locale: "en-AU", timezone: "Australia/Melbourne",
    taxRegime: "AU_GST", taxMode: "INCLUSIVE", taxRegistered: false,
    taxIdentifierType: null, taxIdentifier: null, supplierLegalName: null, supplierTradingName: null,
    standardTaxRate: 10, issuancePolicy: "ON_FINAL_SETTLEMENT", cashRoundingEnabled: false,
    cashRoundingIncrement: null,
  };
  const changes = financialProfileChanges(current, { ...createFinancialProfileDraft(AU), taxMode: "EXCLUSIVE" });
  assert.deepEqual(changes, [{ field: "Tax mode", previousValue: "Tax-inclusive", proposedValue: "Tax-exclusive" }]);
  assert.doesNotMatch(JSON.stringify(changes), /price|item tax rate/i);
});

test("replacement summary includes every persisted financial configuration field", () => {
  const current: ExistingFinancialProfile = {
    country: "AU", currency: "AUD", locale: "en-AU", timezone: "Australia/Melbourne",
    taxRegime: "AU_GST", taxMode: "INCLUSIVE", taxRegistered: false,
    taxIdentifierType: null, taxIdentifier: null, supplierLegalName: null, supplierTradingName: null,
    standardTaxRate: 10, issuancePolicy: "ON_FINAL_SETTLEMENT", cashRoundingEnabled: false,
    cashRoundingIncrement: null,
  };
  const draft = {
    ...createFinancialProfileDraft({ ...AU, activeProfile: current }),
    country: "CA", currency: "CAD", locale: "en-CA", timezone: "America/Toronto",
    taxRegime: "EU_VAT" as const, taxMode: "EXCLUSIVE" as const, taxRegistered: true,
    taxIdentifierType: "OTHER" as const, taxIdentifier: " X-9 ", supplierLegalName: "Legal Co",
    supplierTradingName: "Trading Co", standardTaxRate: "0", issuancePolicy: "ON_SUPPLY" as const,
    cashRoundingEnabled: true, cashRoundingIncrement: "0.05",
  };
  const changes = financialProfileChanges(current, draft);
  assert.deepEqual(changes.map(({ field }) => field), [
    "Country", "Currency", "Locale", "Timezone", "Tax regime", "Tax mode",
    "Tax registration", "Tax identifier type", "Tax identifier", "Supplier legal name",
    "Supplier trading name", "Standard tax rate", "Fiscal issuance policy",
    "Cash rounding", "Cash rounding increment",
  ]);
  assert.deepEqual(changes.find(({ field }) => field === "Supplier legal name"), {
    field: "Supplier legal name", previousValue: "Not set", proposedValue: "Legal Co",
  });
  assert.deepEqual(changes.find(({ field }) => field === "Supplier trading name"), {
    field: "Supplier trading name", previousValue: "Not set", proposedValue: "Trading Co",
  });
  assert.deepEqual(changes.find(({ field }) => field === "Tax identifier type"), {
    field: "Tax identifier type", previousValue: "Not set", proposedValue: "OTHER",
  });
  assert.deepEqual(changes.find(({ field }) => field === "Cash rounding increment"), {
    field: "Cash rounding increment", previousValue: "Not set", proposedValue: "0.05",
  });
});

test("normalization omits formatting-only changes and equates optional empty values with null", () => {
  const current: ExistingFinancialProfile = {
    country: "AU", currency: "AUD", locale: "en-AU", timezone: "Australia/Melbourne",
    taxRegime: "AU_GST", taxMode: "INCLUSIVE", taxRegistered: false,
    taxIdentifierType: null, taxIdentifier: null, supplierLegalName: null, supplierTradingName: null,
    standardTaxRate: "10.00", issuancePolicy: "ON_FINAL_SETTLEMENT", cashRoundingEnabled: false,
    cashRoundingIncrement: null,
  };
  const draft = { ...createFinancialProfileDraft({ ...AU, activeProfile: current }), standardTaxRate: " 10 ", taxIdentifier: "  ", supplierLegalName: "", cashRoundingIncrement: "" };
  assert.deepEqual(financialProfileChanges(current, draft), []);
});

test("zero and false are preserved and distinguished from null and true", () => {
  const current: ExistingFinancialProfile = {
    country: "IN", currency: "INR", locale: "en-IN", timezone: "Asia/Kolkata",
    taxRegime: "INDIA_GST", taxMode: "INCLUSIVE", taxRegistered: true,
    taxIdentifierType: null, taxIdentifier: null, supplierLegalName: null, supplierTradingName: null,
    standardTaxRate: null, issuancePolicy: "ON_FINAL_SETTLEMENT", cashRoundingEnabled: true,
    cashRoundingIncrement: null,
  };
  const draft = {
    ...createFinancialProfileDraft({ ...INDIA, activeProfile: current }),
    taxRegistered: false, standardTaxRate: "0", cashRoundingEnabled: false, cashRoundingIncrement: "",
  };
  const changes = financialProfileChanges(current, draft);
  assert.deepEqual(changes.find(({ field }) => field === "Tax registration"), {
    field: "Tax registration", previousValue: "Yes", proposedValue: "No",
  });
  assert.deepEqual(changes.find(({ field }) => field === "Standard tax rate"), {
    field: "Standard tax rate", previousValue: "Not set", proposedValue: "0",
  });
  assert.deepEqual(changes.find(({ field }) => field === "Cash rounding"), {
    field: "Cash rounding", previousValue: "Yes", proposedValue: "No",
  });
  assert.equal(buildFinancialProfilePayload(draft, 0, operationId).standardTaxRate, 0);
});

test("initial confirmation summary proposes every field without fabricating previous values", () => {
  const changes = financialProfileChanges(null, createFinancialProfileDraft(AU));
  assert.equal(changes.length, 15);
  assert.ok(changes.every(({ previousValue }) => previousValue === null));
  assert.ok(changes.every(({ proposedValue }) => proposedValue.length > 0));

  const card = readFileSync(new URL("../components/settings/financial-profile-card.tsx", import.meta.url), "utf8");
  assert.match(card, /Proposed initial financial configuration/);
  assert.match(card, /Proposed: \{change\.proposedValue\}/);
  assert.match(card, /const changes = financialProfileChanges\(active, reviewedDraft\)/);
});

test("shared schema validation rejects missing required values, malformed numbers, and invalid bounds", () => {
  const draft = createFinancialProfileDraft(AU);
  for (const invalid of [
    { country: "   " }, { currency: "" }, { locale: " " }, { timezone: "Not/A_Zone" },
    { standardTaxRate: "NaN" }, { standardTaxRate: "Infinity" }, { standardTaxRate: "101" },
    { standardTaxRate: "-1" },
    { cashRoundingEnabled: true, cashRoundingIncrement: "" },
  ]) {
    assert.ok(financialProfileDraftIssues({ ...draft, ...invalid }).length > 0, JSON.stringify(invalid));
    assert.throws(() => buildFinancialProfilePayload({ ...draft, ...invalid }, 0, operationId));
  }
});

test("optional identifier type and value must be supplied consistently", () => {
  const draft = createFinancialProfileDraft(AU);
  assert.ok(financialProfileDraftIssues({ ...draft, taxIdentifierType: "ABN", taxIdentifier: "" }).length > 0);
  assert.ok(financialProfileDraftIssues({ ...draft, taxIdentifierType: "", taxIdentifier: "123" }).length > 0);
  assert.ok(financialProfileDraftIssues({ ...draft, taxIdentifierType: "ABN", taxIdentifier: "123" }).length > 0);
});

test("runtime enum and required boolean values are validated by the shared schema", () => {
  const draft = createFinancialProfileDraft(AU);
  const unsupportedRegime = { ...draft };
  Reflect.set(unsupportedRegime, "taxRegime", "CUSTOM");
  const unsupportedMode = { ...draft };
  Reflect.set(unsupportedMode, "taxMode", "UNKNOWN");
  const missingBoolean = { ...draft };
  Reflect.set(missingBoolean, "taxRegistered", undefined);
  for (const invalid of [unsupportedRegime, unsupportedMode, missingBoolean]) {
    assert.ok(financialProfileDraftIssues(invalid).length > 0);
    assert.throws(() => buildFinancialProfilePayload(invalid, 0, operationId));
  }
});

test("existing ABN and GSTIN validation remains enforced", () => {
  const australian = createFinancialProfileDraft(AU);
  assert.ok(financialProfileDraftIssues({ ...australian, taxIdentifierType: "ABN", taxIdentifier: "12345678901" }).length > 0);

  const indian = createFinancialProfileDraft(INDIA);
  assert.ok(financialProfileDraftIssues({ ...indian, taxIdentifierType: "GSTIN", taxIdentifier: "not-a-gstin" }).length > 0);
});

test("draft edits invalidate a previously reviewed confirmation", () => {
  const card = readFileSync(new URL("../components/settings/financial-profile-card.tsx", import.meta.url), "utf8");
  assert.match(card, /setConfirming\(false\);[\s\S]*setDraft\(\(current\) => \(\{ \.\.\.current, \[key\]: value \}\)\)/);
});

test("profile currency derives from persisted settings and reconciles only that draft field", () => {
  const original = { ...createFinancialProfileDraft(AU), supplierLegalName: "Unsaved legal name" };
  assert.equal(authoritativeCurrency(" AUD "), "AUD");
  assert.equal(authoritativeCurrency(undefined), null);
  assert.equal(authoritativeCurrency("  "), null);
  const reconciled = reconcileFinancialProfileDraftCurrency(original, "USD");
  assert.equal(reconciled.currency, "USD");
  assert.equal(reconciled.supplierLegalName, "Unsaved legal name");
  assert.equal(reconcileFinancialProfileDraftCurrency(original, null).currency, "");
  assert.equal(financialProfileDraftIssues(reconcileFinancialProfileDraftCurrency(original, null)).length > 0, true);
});

test("the displayed persisted currency and profile creation payload use the same authority", () => {
  const savedCurrency = "AUD";
  const unsavedRestaurantCurrencyInput = "USD";
  const draft = createFinancialProfileDraft({ ...AU, restaurantCurrency: savedCurrency });
  assert.notEqual(unsavedRestaurantCurrencyInput, draft.currency);
  assert.equal(draft.currency, savedCurrency);
  assert.equal(buildFinancialProfilePayload(draft, 0, operationId).currency, savedCurrency);
  assert.equal(authoritativeCurrency(unsavedRestaurantCurrencyInput), "USD");

  const card = readFileSync(new URL("../components/settings/financial-profile-card.tsx", import.meta.url), "utf8");
  assert.match(card, /restaurantCurrency: restaurant\.currency/);
  assert.match(card, /value=\{restaurantCurrency\} readOnly/);
  assert.match(card, /const canSubmit = canReview && draftCurrencyMatches/);
  assert.match(card, /const canReview = canSubmitFinancialProfile\([\s\S]*currencyAvailable/);
});

test("persisted currency updates invalidate confirmation and require explicit review", () => {
  const card = readFileSync(new URL("../components/settings/financial-profile-card.tsx", import.meta.url), "utf8");
  assert.match(card, /reconcileFinancialProfileDraftCurrency\(draft, persistedCurrency\)/);
  assert.match(card, /reviewedCurrency !== persistedCurrency/);
  assert.match(card, /The persisted restaurant currency changed to/);
  assert.match(card, /setDraft\(\(current\) => reconcileFinancialProfileDraftCurrency\(current, persistedCurrency\)\)/);
  assert.match(card, /setReviewedCurrency\(persistedCurrency\); setReviewedRevision\(revision\); setConfirming\(true\)/);
});

test("legacy editing requires a successful, non-refetching explicit null profile", () => {
  const base = {
    querySuccess: true, queryError: false, queryFetching: false,
    hasActiveProfile: false, creationPending: false, unresolvedOperation: false, refreshRequired: false,
  };
  assert.equal(legacyTaxEligibility(base), "EDITABLE");
  assert.equal(legacyTaxEligibility({ ...base, querySuccess: false }), "LOADING");
  assert.equal(legacyTaxEligibility({ ...base, querySuccess: true, queryFetching: true }), "REFRESHING");
  assert.equal(legacyTaxEligibility({ ...base, queryError: true }), "UNAVAILABLE");
  assert.equal(legacyTaxEligibility({ ...base, hasActiveProfile: true }), "ACTIVE_PROFILE");
  assert.equal(legacyTaxEligibility({ ...base, creationPending: true }), "CREATION_PENDING");
  assert.equal(legacyTaxEligibility({ ...base, unresolvedOperation: true }), "UNRESOLVED_OPERATION");
  assert.equal(legacyTaxEligibility({ ...base, refreshRequired: true }), "REFRESH_REQUIRED");
});

test("legacy tax fields are omitted from protected saves while unrelated branch settings remain", () => {
  const staleEdits = {
    name: "Branch name", address: "Address", phone: "123",
    gstNumber: "stale GST", country: "IN", taxRegime: "INDIA_GST" as const,
    taxMode: "INCLUSIVE" as const, taxLabel: "GST", taxId: "stale ID",
  };
  const protectedPayload = branchSettingsUpdatePayload(staleEdits, false);
  assert.deepEqual(protectedPayload, { name: "Branch name", address: "Address", phone: "123" });
  for (const field of ["gstNumber", "country", "taxRegime", "taxMode", "taxLabel", "taxId"] as const) {
    assert.equal(Object.hasOwn(protectedPayload, field), false);
  }
  assert.deepEqual(branchSettingsUpdatePayload(staleEdits, true), staleEdits);

  const settings = readFileSync(new URL("../app/(dashboard)/settings/page.tsx", import.meta.url), "utf8");
  assert.match(settings, /legacyTaxEligibility\(/);
  assert.match(settings, /profileOperations\.isPending\(operationBranchId\)/);
  assert.match(settings, /profileOperations\.get\(operationBranchId\)/);
  assert.match(settings, /branchSettingsUpdatePayload\([\s\S]*?\},\s*legacyTaxEditable,\s*\)/);
  assert.match(settings, /<LegacyTaxSettingsEditor branch=\{branch\}/);
  assert.match(settings, /draftRef\.current = persistedDraft\.current/);
  assert.match(settings, /profileNotice\?\.refreshPending/);
  assert.match(settings, /Financial configuration is unavailable because saved restaurant settings could not be loaded/);
  assert.match(settings, /updateRestaurant\.isPending \? "REFRESHING" : currencyAuthorityStatus/);
  assert.match(settings, /currencyAuthorityStatus=\{profileCurrencyAuthorityStatus\}/);
  const card = readFileSync(new URL("../components/settings/financial-profile-card.tsx", import.meta.url), "utf8");
  assert.match(card, /if \(!current\.data\) return "UNRESOLVED"/);
  assert.match(card, /profiles\.current\.isFetching && profiles\.current\.data/);
});

test("legacy eligibility remains branch-scoped and profile retry stays immutable", () => {
  const branchA = legacyTaxEligibility({
    querySuccess: true, queryError: false, queryFetching: false,
    hasActiveProfile: true, creationPending: false, unresolvedOperation: false, refreshRequired: false,
  });
  const branchB = legacyTaxEligibility({
    querySuccess: true, queryError: false, queryFetching: false,
    hasActiveProfile: false, creationPending: false, unresolvedOperation: false, refreshRequired: false,
  });
  assert.equal(branchA, "ACTIVE_PROFILE");
  assert.equal(branchB, "EDITABLE");

  const operations = readFileSync(new URL("./financial-profile-operations.ts", import.meta.url), "utf8");
  const card = readFileSync(new URL("../components/settings/financial-profile-card.tsx", import.meta.url), "utf8");
  assert.match(operations, /private readonly requests = new Map<string, ProfileOperation>\(\)/);
  assert.match(card, /operations\.begin\(branchId, \(\) => unresolved\.dto\)/);
  assert.match(card, /targetBranchId: operation\.branchId, dto: operation\.dto/);
});

test("blocks stale branches, pending mutations, and invalid profile drafts", () => {
  assert.equal(canSubmitFinancialProfile({ draftBranchId: "a", activeBranchId: "b", isPending: false, issues: [] }), false);
  assert.equal(canSubmitFinancialProfile({ draftBranchId: "a", activeBranchId: "a", isPending: true, issues: [] }), false);
  assert.equal(canSubmitFinancialProfile({ draftBranchId: "a", activeBranchId: "a", isPending: false, issues: ["bad"] }), false);
  assert.equal(canSubmitFinancialProfile({ draftBranchId: "a", activeBranchId: "a", isPending: false, issues: [] }), true);
});

test("Settings source protects legacy submission until profile state is explicitly null", () => {
  const settings = readFileSync(new URL("../app/(dashboard)/settings/page.tsx", import.meta.url), "utf8");
  assert.match(settings, /const legacyTaxEditable = eligibility === "EDITABLE";/);
  assert.match(settings, /branchSettingsUpdatePayload\([\s\S]*legacyTaxEditable/);
  assert.match(settings, /Legacy fallback tax settings/);
  assert.match(settings, /Financial configuration is unavailable\. Legacy tax fields remain locked/);
});

test("profile hook uses branch-scoped keys, no retries, and refreshes settings/display through the settings prefix", () => {
  const hook = readFileSync(new URL("../hooks/use-tax-profiles.ts", import.meta.url), "utf8");
  assert.match(hook, /const key = \["tax-profiles", branchId\] as const;/);
  assert.match(hook, /retry: false/);
  assert.match(hook, /invalidateQueries\(\{ queryKey: \["settings", targetBranchId\], refetchType: "none" \}\)/);
});

test("profile creation and a subsequent metadata-refresh error remain distinct", () => {
  const card = readFileSync(new URL("../components/settings/financial-profile-card.tsx", import.meta.url), "utf8");
  assert.match(card, /The profile was created, but refreshed financial metadata could not be loaded/);
  assert.match(card, /profiles\.create\.isSuccess/);
});
