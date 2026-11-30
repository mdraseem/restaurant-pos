import { z } from 'zod';

/** ISO checks deliberately use the platform's CLDR data, rather than a
 * hand-maintained country/currency list that inevitably drifts. */
const NON_COUNTRY_REGIONS = new Set(['EU', 'EZ', 'UN', 'ZZ']);

export function isIsoCountryCode(value: string): boolean {
  const code = value.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code) || NON_COUNTRY_REGIONS.has(code)) return false;
  try {
    const label = new Intl.DisplayNames(['en'], { type: 'region' }).of(code);
    return Boolean(label && label !== code && label !== 'Unknown Region');
  } catch {
    return false;
  }
}

export function isIsoCurrencyCode(value: string): boolean {
  const code = value.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return false;
  try {
    return Intl.supportedValuesOf('currency').includes(code);
  } catch {
    return false;
  }
}

export function isValidIanaTimezone(value: string): boolean {
  try {
    Intl.DateTimeFormat('en', { timeZone: value.trim() });
    return true;
  } catch {
    return false;
  }
}

export const isoCountryCodeSchema = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .refine(isIsoCountryCode, 'Use a valid ISO 3166-1 alpha-2 country code');

export const isoCurrencyCodeSchema = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .refine(isIsoCurrencyCode, 'Use a valid ISO 4217 currency code');

export const ianaTimezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine(isValidIanaTimezone, 'Use a valid IANA timezone');

export const REGIONAL_COUNTRIES = [
  ['AU', 'Australia'], ['CA', 'Canada'], ['DE', 'Germany'], ['ES', 'Spain'],
  ['FR', 'France'], ['GB', 'United Kingdom'], ['IE', 'Ireland'], ['IN', 'India'],
  ['IT', 'Italy'], ['JP', 'Japan'], ['NZ', 'New Zealand'], ['US', 'United States'],
] as const;

export const REGIONAL_CURRENCIES = [
  ['AUD', 'Australian dollar'], ['CAD', 'Canadian dollar'], ['EUR', 'Euro'],
  ['GBP', 'Pound sterling'], ['INR', 'Indian rupee'], ['JPY', 'Japanese yen'],
  ['NZD', 'New Zealand dollar'], ['USD', 'US dollar'],
] as const;

export const REGIONAL_TIMEZONES = [
  'Australia/Sydney', 'Asia/Kolkata', 'Europe/London', 'Europe/Madrid',
  'Europe/Paris', 'America/New_York', 'America/Los_Angeles', 'America/Toronto',
  'Pacific/Auckland', 'Asia/Tokyo',
] as const;
