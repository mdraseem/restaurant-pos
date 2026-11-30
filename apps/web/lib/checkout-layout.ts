import { round2 } from "./pricing-preview.ts";

export const CHECKOUT_PANEL_FLOW = ["order", "payment", "optional", "footer"] as const;

/** Presentation-only: settlement arithmetic remains server-authoritative. */
export function getCheckoutBalancePresentation(balanceDue: number, amountPaid: number, giftCardApplied: number) {
  return {
    showAmountPaid: amountPaid > 0,
    balanceDue: Math.max(round2(balanceDue - giftCardApplied), 0),
  };
}

export function getCheckoutAdjustmentsSummary(input: {
  discountMode: "PERCENT" | "FLAT";
  discountValue: string;
  tipAmount: string;
  pointsToRedeem: string;
}): string {
  const details: string[] = [];
  const discount = Number(input.discountValue);
  const tip = Number(input.tipAmount);
  const points = Number(input.pointsToRedeem);

  if (Number.isFinite(discount) && discount > 0) {
    details.push(
      input.discountMode === "PERCENT" ? `Discount ${discount}%` : "Discount applied",
    );
  }
  if (Number.isFinite(tip) && tip > 0) details.push("Tip entered");
  if (Number.isFinite(points) && points > 0) details.push("Loyalty points selected");

  return details.length > 0
    ? details.join(" · ")
    : "Discount, tip and loyalty options";
}

export function getCheckoutValueSummary(input: {
  couponInput: string;
  appliedCoupon: string;
  giftCardCode: string;
  giftCardBalance: number | null;
}): string {
  const details: string[] = [];

  if (input.appliedCoupon) details.push(`Coupon ${input.appliedCoupon} applied`);
  else if (input.couponInput.trim()) details.push("Coupon entered");
  if (input.giftCardBalance !== null) details.push("Gift card checked");
  else if (input.giftCardCode.trim()) details.push("Gift card entered");

  return details.length > 0 ? details.join(" · ") : "Coupon and gift card options";
}
