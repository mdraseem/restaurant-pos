export type DashboardConnectionState = "connecting" | "live" | "offline";

export function dashboardLocale(country?: string): string | undefined {
  const normalized = country?.trim().toUpperCase();
  return normalized && /^[A-Z]{2}$/.test(normalized) ? `en-${normalized}` : undefined;
}

export function formatDashboardCurrency(value: number | string, currency: string, country?: string): string {
  const amount = typeof value === "string" ? Number(value) : value;
  const locale = dashboardLocale(country);
  if (!Number.isFinite(amount) || !currency) return "—";

  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(amount);
  }
}

export function dashboardConnectionCopy(state: DashboardConnectionState) {
  if (state === "live") return { label: "Live updates connected", tone: "success" as const };
  if (state === "offline") return { label: "Live updates unavailable", tone: "critical" as const };
  return { label: "Connecting live updates", tone: "warning" as const };
}
