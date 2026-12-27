interface Gateway {
  key: string;
  name: string;
  description: string;
  countries: string[] | null;
  connection: unknown;
}

// Gateways already set up come first whatever their country, so they can always
// be managed; then those made for the chosen country, then the worldwide ones.
export function gatewaysForCountry<T extends Gateway>(gateways: T[], country: string): T[] {
  const rank = (g: T) => (g.connection ? 0 : g.countries ? 1 : 2);
  return gateways
    .filter((g) => g.connection || !g.countries || g.countries.includes(country))
    .sort((a, b) => rank(a) - rank(b));
}

// Blank secrets are left out so the saved ones are kept. Other fields are always
// sent, so clearing one removes it.
export function credentialsToSend(
  fields: { key: string; secret: boolean }[],
  values: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    fields
      .map((f) => [f.key, (values[f.key] ?? "").trim()] as const)
      .filter(([key, value]) => value !== "" || !fields.find((f) => f.key === key)?.secret),
  );
}
