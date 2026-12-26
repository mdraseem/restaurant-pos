// Sections of Settings > General. The id is the `?section=` value in the URL.
export const SETTINGS_SECTIONS = [
  { id: "restaurant", label: "Restaurant" },
  { id: "payments", label: "Tax & payments" },
  { id: "sales", label: "Sales & loyalty" },
  { id: "online", label: "Online orders & kiosk" },
  { id: "device", label: "This device" },
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]["id"];

export function settingsSectionFrom(value: string | null | undefined): SettingsSection {
  return SETTINGS_SECTIONS.find((section) => section.id === value)?.id ?? "restaurant";
}

export function settingsSectionHref(section: SettingsSection): string {
  return section === "restaurant" ? "/settings" : `/settings?section=${section}`;
}
