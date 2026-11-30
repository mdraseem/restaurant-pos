import { formatMoney } from "./format.ts";

export interface OrderListFinancialContext {
  currency: string;
  locale: string;
}

export function formatOrderListTotal(
  amount: number | string,
  financialContext: OrderListFinancialContext | null,
  formatActiveMoney: (amount: number | string) => string,
) {
  return financialContext
    ? formatMoney(amount, financialContext)
    : formatActiveMoney(amount);
}
