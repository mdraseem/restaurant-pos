import {
  isIsoCountryCode,
  isIsoCurrencyCode,
  isValidIanaTimezone,
  REGIONAL_COUNTRIES,
  REGIONAL_CURRENCIES,
  REGIONAL_TIMEZONES,
} from "@nodedr-restaurant/types";

export interface RegionalOption {
  value: string;
  label: string;
}

// Active ISO 4217 currencies. Intl also lists retired ones (DEM, FRF...).
// Three-decimal currencies (BHD, IQD, JOD, KWD, LYD, OMR, TND) are left out
// because amounts are stored with two decimals.
const ACTIVE_CURRENCIES = `
AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF
CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD
HKD HNL HTG HUF IDR ILS INR IRR ISK JMD JPY KES KGS KHR KMF KPW KRW KYD KZT LAK LBP LKR LRD LSL MAD
MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD PAB PEN PGK PHP PKR PLN
PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SYP SZL THB TJS TMT TOP TRY
TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XCG XOF XPF YER ZAR ZMW ZWG`.trim().split(/\s+/);

// Codes Intl can name that are not countries: pseudo-locales, outlying regions
// and exceptional reservations.
const NOT_COUNTRIES = new Set(["AC", "CP", "CQ", "DG", "EA", "IC", "QO", "TA", "XA", "XB"]);

// Browsers still report some zones under their old names.
const RENAMED_TIMEZONES: Record<string, string> = {
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Europe/Kiev": "Europe/Kyiv",
};

const byLabel = (a: RegionalOption, b: RegionalOption) => a.label.localeCompare(b.label, "en");

// The common choices come first, then everything else alphabetically.
function commonFirst(common: readonly string[], options: RegionalOption[]): RegionalOption[] {
  const byValue = new Map(options.map((option) => [option.value, option]));
  const first = common.flatMap((value) => byValue.get(value) ?? []);
  return [...first, ...options.filter((option) => !common.includes(option.value)).sort(byLabel)];
}

function once<T>(build: () => T): () => T {
  let cached: T | undefined;
  return () => (cached ??= build());
}

export const countryOptions = once(() => {
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  const options = letters
    .flatMap((first) => letters.map((second) => first + second))
    // Retired codes (UK, SU...) canonicalise to a different code.
    .filter((code) => !NOT_COUNTRIES.has(code) && new Intl.Locale(`und-${code}`).region === code)
    .filter((code) => isIsoCountryCode(code))
    .map((code) => ({ value: code, label: `${names.of(code)} (${code})` }));
  return commonFirst(REGIONAL_COUNTRIES.map(([code]) => code), options);
});

export const currencyOptions = once(() => {
  const names = new Intl.DisplayNames(["en"], { type: "currency" });
  const options = ACTIVE_CURRENCIES.filter(isIsoCurrencyCode).map((code) => ({
    value: code,
    label: `${code} – ${names.of(code)}`,
  }));
  return commonFirst(REGIONAL_CURRENCIES.map(([code]) => code), options);
});

export const timezoneOptions = once(() => {
  const zones = Intl.supportedValuesOf("timeZone").map((zone) => {
    const renamed = RENAMED_TIMEZONES[zone];
    return renamed && isValidIanaTimezone(renamed) ? renamed : zone;
  });
  const options = [...new Set([...REGIONAL_TIMEZONES, ...zones])].map((zone) => ({
    value: zone,
    label: zone.replaceAll("_", " "),
  }));
  return commonFirst(REGIONAL_TIMEZONES, options);
});

// A saved value outside the list still has to show and stay selectable.
export function withSavedOption(options: RegionalOption[], value: string): RegionalOption[] {
  if (!value || options.some((option) => option.value === value)) return options;
  return [{ value, label: value }, ...options];
}
