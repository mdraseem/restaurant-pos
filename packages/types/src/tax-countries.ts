import { gstinPattern, isValidAustralianAbn } from "./financial-tax-profiles";
import type { TaxMode, TaxRegime } from "./tax";

// Starting tax settings per country for a branch without a financial profile.
// `rate` is the rate most restaurant meals are charged at, checked December
// 2026. It only pre-fills new menu items; every value can be changed by the
// owner. A null rate means it depends on the state, province or business, or
// is not known well enough to suggest.
export interface CountryTaxRules {
  regime: TaxRegime;
  /** What the tax is called on receipts. */
  taxLabel: string;
  /** What the registration number is called on receipts. */
  taxIdLabel: string;
  /** Settings field label, when it accepts more than one kind of number. */
  taxIdFieldLabel: string;
  taxIdHint?: string;
  defaultMode: TaxMode;
  rate: number | null;
  rateNote?: string;
}

type Row = [taxLabel: string, taxIdLabel: string, rate: number | null, rateNote?: string];

const EU_ROWS: Record<string, Row> = {
  AT: ["VAT", "VAT No.", 10, "Food 10%, drinks 20%."],
  BE: ["VAT", "VAT No.", 12, "Food 12%, drinks 21%."],
  BG: ["VAT", "VAT No.", 20],
  CY: ["VAT", "VAT No.", 9, "Food 9%, alcohol 19%."],
  CZ: ["VAT", "VAT No.", 12, "Food 12%, most drinks 21%."],
  DE: ["VAT", "VAT No.", 7, "Food 7%, drinks 19%."],
  DK: ["VAT", "VAT No.", 25],
  EE: ["VAT", "VAT No.", 24],
  FI: ["VAT", "VAT No.", 13.5, "Food 13.5%, alcohol 25.5%."],
  FR: ["VAT", "VAT No.", 10, "Food 10%, alcohol 20%."],
  GR: ["VAT", "VAT No.", 13, "Food 13%, alcohol 24%."],
  HR: ["VAT", "VAT No.", 13, "Food 13%, drinks 25%."],
  HU: ["VAT", "VAT No.", 5, "Meals 5%, most drinks 27%."],
  IE: ["VAT", "VAT No.", 9, "Food 9%, alcohol and soft drinks 23%."],
  IT: ["VAT", "VAT No.", 10],
  LT: ["VAT", "VAT No.", 12, "Food 12%, alcohol 21%."],
  LU: ["VAT", "VAT No.", 3, "Food 3%, alcohol 17%."],
  LV: ["VAT", "VAT No.", 21],
  MT: ["VAT", "VAT No.", 18],
  NL: ["VAT", "VAT No.", 9, "Food and soft drinks 9%, alcohol 21%."],
  PL: ["VAT", "VAT No.", 8, "Food 8%, most drinks 23%."],
  PT: ["VAT", "VAT No.", 13, "Food 13%, alcohol and soft drinks 23% on the mainland."],
  RO: ["VAT", "VAT No.", 11, "Food 11%, alcohol 21%."],
  SE: ["VAT", "VAT No.", 12, "Food 12%, alcohol 25%."],
  SI: ["VAT", "VAT No.", 9.5, "Food 9.5%, drinks 22%."],
  SK: ["VAT", "VAT No.", 5, "Food 5%, alcohol 23%."],
};

const OTHER_ROWS: Record<string, Row> = {
  AE: ["VAT", "TRN", 5],
  AR: ["IVA", "CUIT", 21],
  AU: ["GST", "ABN", 10, "Most restaurant food and drink is 10%. Set 0% on any GST-free item."],
  BD: ["VAT", "BIN", null],
  BH: ["VAT", "VAT No.", 10],
  BR: ["Impostos", "CNPJ", null, "Depends on your state and tax regime."],
  CA: ["GST/HST", "GST/HST No.", null, "Depends on your province, for example 5% in Alberta, 13% in Ontario, 14% in Nova Scotia. Add any provincial sales tax."],
  CH: ["VAT", "VAT No.", 8.1, "Eating in 8.1%, takeaway food 2.6%."],
  CL: ["IVA", "RUT", 19],
  CO: ["INC", "NIT", 8, "Restaurants usually charge the 8% consumption tax. Franchises charge IVA at 19%."],
  EG: ["VAT", "Tax Reg. No.", 14],
  GB: ["VAT", "VAT No.", 20, "Eating in and hot takeaway are 20%. Some cold takeaway food is 0%."],
  ID: ["PB1", "NPWP", 10, "Restaurant tax is set by your local government, up to 10%."],
  IL: ["VAT", "VAT No.", 18],
  IS: ["VAT", "VAT No.", 11, "Food 11%, alcohol 24%."],
  JP: ["Consumption Tax", "Invoice Reg. No.", 10, "Eating in and alcohol 10%, takeaway food 8%."],
  KE: ["VAT", "KRA PIN", 16],
  KR: ["VAT", "Business Reg. No.", 10],
  LK: ["VAT", "VAT No.", 18],
  MX: ["IVA", "RFC", 16],
  MY: ["Service Tax", "SST No.", 6],
  NG: ["VAT", "TIN", 7.5],
  NO: ["VAT", "Org. No.", 25, "Eating in 25%, takeaway food 15%."],
  NP: ["VAT", "PAN/VAT No.", 13],
  NZ: ["GST", "GST No.", 15],
  OM: ["VAT", "VATIN", 5],
  PE: ["IGV", "RUC", 18],
  PH: ["VAT", "TIN", 12],
  PK: ["Sales Tax", "NTN", null, "Depends on your province and how the customer pays."],
  SA: ["VAT", "VAT No.", 15],
  SG: ["GST", "GST Reg. No.", 9],
  TH: ["VAT", "Tax ID", 7],
  TR: ["KDV", "VKN", 10, "Food 10%, alcohol 20%."],
  TW: ["Business Tax", "Tax ID", 5],
  TZ: ["VAT", "TIN", 18],
  UG: ["VAT", "TIN", 18],
  VN: ["VAT", "MST", null, "The standard rate is 10%. A temporary 8% rate has applied; check which one is current."],
  ZA: ["VAT", "VAT No.", 15],
};

function rules(regime: TaxRegime, [taxLabel, taxIdLabel, rate, rateNote]: Row): CountryTaxRules {
  return { regime, taxLabel, taxIdLabel, taxIdFieldLabel: taxIdLabel, defaultMode: "INCLUSIVE", rate, rateNote };
}

const COUNTRY_TAX_RULES: Record<string, CountryTaxRules> = {
  ...Object.fromEntries(Object.entries(EU_ROWS).map(([code, row]) => [code, rules("EU_VAT", row)])),
  ...Object.fromEntries(Object.entries(OTHER_ROWS).map(([code, row]) => [code, rules("CUSTOM", row)])),
  IN: rules("INDIA_GST", ["GST", "GSTIN", 5, "Most restaurants charge 5%. Restaurants in higher-priced hotels charge 18%."]),
  ES: rules("ES_IVA", ["IVA", "NIF/CIF", 10, "Restaurant service 10%, general rate 21%."]),
  US: {
    ...rules("US_SALES_TAX", ["Sales Tax", "Sales Tax / EIN", null, "Depends on your state and city, commonly 6–10%."]),
    defaultMode: "EXCLUSIVE",
  },
};
COUNTRY_TAX_RULES.CA.defaultMode = "EXCLUSIVE";
Object.assign(COUNTRY_TAX_RULES.AU, {
  taxIdFieldLabel: "ABN or ACN",
  taxIdHint: "Use your ABN if you have one. GST tax invoices must show an ABN.",
});

const GENERIC_RULES = rules("CUSTOM", ["Tax", "Tax ID", null]);

export function countryTaxRules(country: string | null | undefined): CountryTaxRules {
  const code = country?.trim().toUpperCase() ?? "";
  return Object.hasOwn(COUNTRY_TAX_RULES, code) ? COUNTRY_TAX_RULES[code] : GENERIC_RULES;
}

export function isValidAustralianAcn(value: string): boolean {
  const digits = value.replace(/\s/g, "");
  if (!/^\d{9}$/.test(digits)) return false;
  const sum = [...digits.slice(0, 8)].reduce((total, digit, index) => total + Number(digit) * (8 - index), 0);
  return (10 - (sum % 10)) % 10 === Number(digits[8]);
}

/** Problem with a branch tax number, or null. Only checks formats that are certain. */
export function taxIdIssue(country: string, taxId: string | null | undefined): string | null {
  const id = taxId?.replace(/\s/g, "").toUpperCase();
  if (!id) return null;
  if (country === "AU" && !isValidAustralianAbn(id) && !isValidAustralianAcn(id)) {
    return "Enter a valid ABN (11 digits) or ACN (9 digits)";
  }
  if (country === "IN" && !gstinPattern.test(id)) return "Enter a valid 15-character GSTIN";
  return null;
}
