import { z } from "zod";
import { ianaTimezoneSchema, isoCountryCodeSchema, isoCurrencyCodeSchema } from "./regional";

// The restaurant's brand name renders in the app shell's top-of-sidebar
// header (fixed-width column, next to the logo) — a name much past this
// starts wrapping/truncating there, so the settings form enforces the same
// limit the layout was built around rather than letting it overflow.
export const RESTAURANT_NAME_MAX_LENGTH = 40;

// Optional text the operator can clear. Blank is stored as null, not "": payslips
// and VERI*FACTU use `legalName ?? name`, so "" would leave the issuer empty.
const clearableTextSchema = z
  .string()
  .trim()
  .transform((value) => value || null)
  .nullable()
  .optional();

export const restaurantSettingsSchema = z.object({
  name: z.string().min(1).max(RESTAURANT_NAME_MAX_LENGTH).optional(),
  legalName: clearableTextSchema,
  // Shown in place of the product logo in the app shell header and on the
  // login screen once set. Square, ~256x256px+ PNG/SVG with a transparent
  // background reads best in that slot — see the settings page hint text.
  logoUrl: z.string().max(2048).optional().nullable(),
  // A restaurant's currency is a financial setting, so the service additionally
  // refuses a change once orders or versioned tax profiles exist.
  currency: isoCurrencyCodeSchema.optional(),
  timezone: ianaTimezoneSchema.optional(),
  // Null is intentional for legacy restaurants until an operator chooses one.
  defaultCountry: isoCountryCodeSchema.nullable().optional(),
  // UPI id such as "name@okbank" (VPA format per NPCI: handle@psp).
  upiVpa: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,64}$/, "Enter a valid UPI id like name@bank")
    .optional()
    .nullable(),
  upiPayeeName: z.string().trim().max(60).optional().nullable(),
  loyaltyPointValue: z.coerce.number().min(0).optional(),
  loyaltyEarnPerCurrency: z.coerce.number().int().positive().optional(),
  referralEnabled: z.boolean().optional(),
  referralSharerPoints: z.coerce.number().int().min(0).max(100000).optional(),
  referralReferredPoints: z.coerce.number().int().min(0).max(100000).optional(),
  referralMinPurchase: z.coerce.number().min(0).max(1000000).optional(),
  onlineMinOrderAmount: z.coerce.number().min(0).max(1000000).optional(),
  maxManualDiscountPercent: z.coerce.number().min(0).max(100).optional(),
  requireDiscountReason: z.boolean().optional(),
}).strict();
export type RestaurantSettingsDto = z.infer<typeof restaurantSettingsSchema>;

import { TAX_MODES, TAX_REGIMES } from "./tax";
import { taxIdIssue } from "./tax-countries";

export const branchSettingsSchema = z.object({
  name: z.string().min(1).optional(),
  address: clearableTextSchema,
  phone: clearableTextSchema,
  gstNumber: z.string().optional(),
  // Multi-region tax config — see tax.ts for the regime presets this
  // pairs with (label, default mode, CGST/SGST split).
  country: isoCountryCodeSchema.optional(),
  taxRegime: z.enum(TAX_REGIMES).optional(),
  taxMode: z.enum(TAX_MODES).optional(),
  taxLabel: z.string().max(30).optional().nullable(),
  taxId: z.string().max(50).optional().nullable(),
  // Pre-fills the rate on new menu items. Null follows the country's usual rate.
  defaultTaxRatePercent: z.number().min(0).max(100).nullable().optional(),
  // Online order / table-booking handling (false = staff accept manually).
  autoConfirmOrders: z.boolean().optional(),
  autoConfirmReservations: z.boolean().optional(),
  // Self-service kiosk: which service-mode buttons the start screen offers.
  kioskDineInEnabled: z.boolean().optional(),
  kioskTakeawayEnabled: z.boolean().optional(),
  // Thermal printer (direct ESC/POS): paper, code page and column override.
  printerPaperWidthMm: z.union([z.literal(58), z.literal(80)]).optional(),
  printerCodepage: z.enum(["CP437", "CP850", "CP858", "CP1252"]).optional(),
  printerColumns: z.number().int().min(20).max(64).nullable().optional(),
  // How the server reaches the thermal printer: USB attached to the server,
  // or a network printer (raw ESC/POS over TCP, normally port 9100).
  printerConnection: z.enum(["USB", "NETWORK"]).optional(),
  printerHost: z
    .string()
    .trim()
    .max(253)
    .regex(/^[A-Za-z0-9.-]+$/, "Use an IP address or host name")
    .nullable()
    .optional(),
  printerPort: z.number().int().min(1).max(65535).optional(),
}).strict().superRefine((value, context) => {
  const issue = value.country ? taxIdIssue(value.country, value.taxId) : null;
  if (issue) context.addIssue({ code: "custom", path: ["taxId"], message: issue });
});
export type BranchSettingsDto = z.infer<typeof branchSettingsSchema>;

export const posTerminalSchema = z.object({
  identifier: z.string().trim().min(3).max(80).regex(/^[A-Za-z0-9_-]+$/),
  displayName: z.string().trim().min(1).max(80),
  defaultCashDrawerId: z.string().min(1).nullable().optional(),
  isActive: z.boolean().optional(),
});
export const updatePosTerminalSchema = posTerminalSchema.partial().omit({ identifier: true });
export type PosTerminalDto = z.infer<typeof posTerminalSchema>;
export type UpdatePosTerminalDto = z.infer<typeof updatePosTerminalSchema>;
export const terminalEnrollmentSchema = z.object({ workstationLabel: z.string().trim().min(1).max(80).optional() });
export const resolveTerminalEnrollmentSchema = z.object({ credential: z.string().min(32).max(256) });
export const activateTerminalSessionSchema = resolveTerminalEnrollmentSchema;
