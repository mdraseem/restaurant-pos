import { z } from "zod";

const money = z.coerce.number().finite().nonnegative().max(1_000_000);

export const cashDrawerSchema = z.object({
  name: z.string().trim().min(1).max(80),
  terminalLabel: z.string().trim().min(1).max(80).optional(),
});
export type CashDrawerDto = z.infer<typeof cashDrawerSchema>;

export const openCashShiftSchema = z.object({
  drawerId: z.string().min(1),
  openingFloat: money,
});
export type OpenCashShiftDto = z.infer<typeof openCashShiftSchema>;

export const cashMovementSchema = z.object({
  type: z.enum(["PAID_IN", "PAID_OUT", "CASH_DROP"]),
  amount: money.refine((value) => value > 0, "Amount must be greater than zero"),
  reason: z.string().trim().min(1).max(240),
  requestId: z.string().trim().min(8).max(96),
});
export type CashMovementDto = z.infer<typeof cashMovementSchema>;

export const closeCashShiftSchema = z.object({
  countedCash: money,
});
export type CloseCashShiftDto = z.infer<typeof closeCashShiftSchema>;
