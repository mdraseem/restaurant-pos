export interface MoneyFormatContext {
  currency: string;
  /** A persisted profile locale wins; country is only a UI fallback. */
  locale?: string | null;
  country?: string | null;
}

export function localeForMoney(context: MoneyFormatContext): string {
  if (context.locale) return context.locale;
  const country = context.country?.trim().toUpperCase();
  return country && /^[A-Z]{2}$/.test(country) ? `en-${country}` : "en-IN";
}

export function formatCurrency(value: number | string, currency: string, locale?: string): string {
  const amount = typeof value === "string" ? Number(value) : value;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
  }).format(amount);
}

export function formatMoney(value: number | string, context: MoneyFormatContext): string {
  return formatCurrency(value, context.currency, localeForMoney(context));
}
