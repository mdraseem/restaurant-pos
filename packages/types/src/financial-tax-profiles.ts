import { z } from 'zod';
import { ianaTimezoneSchema, isoCountryCodeSchema, isoCurrencyCodeSchema, isValidIanaTimezone } from './regional';

export const TAX_PROFILE_REGIMES = [
  'AU_GST',
  'INDIA_GST',
  'US_SALES_TAX',
  'EU_VAT',
  'ES_IVA',
  'CUSTOM',
] as const;

export const FISCAL_ISSUANCE_POLICIES = [
  'ON_SUPPLY',
  'ON_FINAL_SETTLEMENT',
  'MANUAL_AUTHORIZED',
] as const;

export const TAX_IDENTIFIER_TYPES = ['ABN', 'GSTIN', 'OTHER'] as const;

const countryCode = isoCountryCodeSchema;
const currencyCode = isoCurrencyCodeSchema;
export { isValidIanaTimezone } from './regional';

export function isValidAustralianAbn(value: string): boolean {
  const digits = value.replace(/\s/g, '');
  if (!/^\d{11}$/.test(digits)) return false;

  const weights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  const checksum = digits
    .split('')
    .map(Number)
    .map((digit, index) => (index === 0 ? digit - 1 : digit))
    .reduce((sum, digit, index) => sum + digit * weights[index], 0);
  return checksum % 89 === 0;
}

export const gstinPattern = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export const taxProfileCreateSchema = z
  .object({
    expectedRevision: z.number().int().min(0).max(2147483647),
    operationId: z.string().uuid(),
    country: countryCode,
    currency: currencyCode,
    locale: z.string().trim().min(2).max(35),
    timezone: ianaTimezoneSchema,
    taxRegime: z.enum(TAX_PROFILE_REGIMES),
    taxMode: z.enum(['INCLUSIVE', 'EXCLUSIVE']),
    taxRegistered: z.boolean(),
    taxIdentifierType: z.enum(TAX_IDENTIFIER_TYPES).nullable().optional(),
    taxIdentifier: z.string().trim().max(50).nullable().optional(),
    supplierLegalName: z.string().trim().min(1).max(200).nullable().optional(),
    supplierTradingName: z.string().trim().min(1).max(200).nullable().optional(),
    standardTaxRate: z.number().min(0).max(100).nullable().optional(),
    issuancePolicy: z.enum(FISCAL_ISSUANCE_POLICIES),
    cashRoundingEnabled: z.boolean().default(false),
    cashRoundingIncrement: z.number().positive().max(1).nullable().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    const identifier = value.taxIdentifier?.replace(/\s/g, '') ?? null;
    if (identifier && !value.taxIdentifierType) {
      context.addIssue({ code: 'custom', path: ['taxIdentifierType'], message: 'Choose the identifier type' });
    }
    if (!identifier && value.taxIdentifierType) {
      context.addIssue({ code: 'custom', path: ['taxIdentifier'], message: 'Enter the identifier value' });
    }
    if (value.country === 'AU' && value.taxRegime !== 'AU_GST') {
      context.addIssue({ code: 'custom', path: ['taxRegime'], message: 'Australian profiles must use AU_GST' });
    }
    if (value.taxRegime === 'AU_GST' && value.country !== 'AU') {
      context.addIssue({ code: 'custom', path: ['country'], message: 'AU_GST requires country AU' });
    }
    if (value.taxRegime === 'INDIA_GST' && value.country !== 'IN') {
      context.addIssue({ code: 'custom', path: ['country'], message: 'INDIA_GST requires country IN' });
    }
    if (value.country === 'AU' && value.taxIdentifierType && value.taxIdentifierType !== 'ABN') {
      context.addIssue({ code: 'custom', path: ['taxIdentifierType'], message: 'Australian tax identifiers must use ABN' });
    }
    if (value.taxIdentifierType === 'ABN' && identifier && !isValidAustralianAbn(identifier)) {
      context.addIssue({ code: 'custom', path: ['taxIdentifier'], message: 'Enter a valid Australian Business Number (ABN)' });
    }
    if (value.taxIdentifierType === 'GSTIN' && identifier && !gstinPattern.test(identifier)) {
      context.addIssue({ code: 'custom', path: ['taxIdentifier'], message: 'Enter a valid GSTIN format' });
    }
    if (value.taxRegime === 'AU_GST' && value.standardTaxRate !== undefined && value.standardTaxRate !== null && value.standardTaxRate !== 10) {
      context.addIssue({ code: 'custom', path: ['standardTaxRate'], message: 'AU_GST standard tax rate is 10%' });
    }
    if (value.cashRoundingEnabled && value.cashRoundingIncrement !== 0.05) {
      context.addIssue({ code: 'custom', path: ['cashRoundingIncrement'], message: 'Cash rounding uses a 0.05 increment' });
    }
    if (!value.cashRoundingEnabled && value.cashRoundingIncrement != null) {
      context.addIssue({ code: 'custom', path: ['cashRoundingIncrement'], message: 'Disable the increment when cash rounding is disabled' });
    }
  });

export type TaxProfileCreateDto = z.infer<typeof taxProfileCreateSchema>;

export const taxProfileActivateSchema = z.object({
  expectedRevision: z.number().int().min(0).max(2147483647),
}).strict();
export type TaxProfileActivateDto = z.infer<typeof taxProfileActivateSchema>;
