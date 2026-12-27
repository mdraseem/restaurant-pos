import assert from "node:assert/strict";
import test from "node:test";
import {
  branchSettingsSchema,
  countryTaxRules,
  isIsoCountryCode,
  resolveTaxIdLabel,
  resolveTaxLabel,
  taxIdIssue,
} from "@nodedr-restaurant/types";
import {
  branchTaxDraftForCountry,
  branchTaxPayload,
  initialBranchTaxDraft,
  newItemTaxRate,
  type SavedBranchTax,
} from "./branch-tax-settings.ts";
import { countryOptions } from "./regional-options.ts";

const NEW_BRANCH: SavedBranchTax = {
  country: "IN", taxRegime: "INDIA_GST", taxMode: "INCLUSIVE",
  taxLabel: null, taxId: null, gstNumber: null, defaultTaxRatePercent: null,
};

test("an unconfigured branch opens on the restaurant's country", () => {
  assert.deepEqual(initialBranchTaxDraft(NEW_BRANCH, "AU"), {
    country: "AU", taxMode: "INCLUSIVE", taxLabel: "", taxId: "", taxRate: "10",
  });
  assert.equal(initialBranchTaxDraft(NEW_BRANCH, null).country, "IN");
});

test("a branch with its own choice is not switched", () => {
  assert.equal(initialBranchTaxDraft({ ...NEW_BRANCH, gstNumber: "27ABCDE1234F1Z5" }, "AU").country, "IN");
  // India saved on purpose without a number.
  const saved = branchTaxPayload(branchTaxDraftForCountry(NEW_BRANCH, "IN"));
  assert.equal(initialBranchTaxDraft({ ...NEW_BRANCH, ...saved } as SavedBranchTax, "AU").country, "IN");
});

test("changing country never carries the old tax number across", () => {
  const india = { ...NEW_BRANCH, gstNumber: "27ABCDE1234F1Z5" };
  assert.equal(branchTaxDraftForCountry(india, "AU").taxId, "");
  assert.equal(branchTaxDraftForCountry(india, "IN").taxId, "27ABCDE1234F1Z5");
});

test("payload follows the country and stores only a changed rate", () => {
  const au = { ...branchTaxDraftForCountry(NEW_BRANCH, "AU"), taxId: " 51 824 753 556 " };
  assert.deepEqual(branchTaxPayload(au), {
    country: "AU", taxRegime: "CUSTOM", taxMode: "INCLUSIVE", taxLabel: null,
    taxId: "51 824 753 556", defaultTaxRatePercent: null,
  });
  const us = branchTaxDraftForCountry(NEW_BRANCH, "US");
  assert.deepEqual([us.taxMode, us.taxRate], ["EXCLUSIVE", ""]);
  assert.equal(branchTaxPayload({ ...us, taxRate: "8.25" }).defaultTaxRatePercent, 8.25);
  assert.equal(branchTaxPayload(branchTaxDraftForCountry(NEW_BRANCH, "ES")).taxRegime, "ES_IVA");
  assert.equal(branchTaxPayload({ ...au, country: "IN", taxId: "" }).gstNumber, "");
});

test("new items start at the branch rate, else the country's", () => {
  assert.equal(newItemTaxRate({ country: "AU", defaultTaxRatePercent: null }), "10");
  assert.equal(newItemTaxRate({ country: "US", defaultTaxRatePercent: "8.25" }), "8.25");
  assert.equal(newItemTaxRate({ country: "US", defaultTaxRatePercent: null }), "");
  assert.equal(newItemTaxRate({ country: "IN", financialProfile: { country: "AU" } }), "10");
});

test("Australian and Indian numbers are checked, others are accepted", () => {
  assert.equal(taxIdIssue("AU", "51 824 753 556"), null);
  assert.equal(taxIdIssue("AU", "004 085 616"), null);
  assert.match(taxIdIssue("AU", "51 824 753 557") ?? "", /ABN/);
  assert.match(taxIdIssue("AU", "004 085 617") ?? "", /ACN/);
  assert.match(taxIdIssue("IN", "123") ?? "", /GSTIN/);
  assert.equal(taxIdIssue("NZ", "anything"), null);
  assert.equal(branchSettingsSchema.safeParse({ country: "AU", taxId: "123" }).success, false);
  assert.equal(branchSettingsSchema.safeParse({ country: "AU", taxId: null }).success, true);
});

test("receipt labels follow the country, and older branches keep theirs", () => {
  assert.equal(resolveTaxLabel("CUSTOM", null, "AU"), "GST");
  assert.equal(resolveTaxIdLabel("CUSTOM", "AU", "51 824 753 556"), "ABN");
  assert.equal(resolveTaxIdLabel("CUSTOM", "AU", "004 085 616"), "ACN");
  assert.equal(resolveTaxLabel("CUSTOM", "Levy", "AU"), "Levy");
  assert.equal(resolveTaxLabel("CUSTOM", null, "IN"), "Tax");
  assert.equal(resolveTaxIdLabel("EU_VAT", "DE"), "VAT No.");
  assert.equal(resolveTaxLabel("INDIA_GST", null, "IN"), "GST");
});

test("every country in the picker has usable rules", () => {
  for (const { value } of countryOptions()) {
    assert.ok(isIsoCountryCode(value));
    const rules = countryTaxRules(value);
    assert.ok(rules.taxLabel && rules.taxIdLabel && rules.taxLabel.length <= 30);
    assert.ok(rules.rate === null || (rules.rate > 0 && rules.rate <= 27));
  }
  assert.equal(countryTaxRules("constructor").taxLabel, "Tax");
});
