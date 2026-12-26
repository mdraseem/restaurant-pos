"use client";

import { kitchenProgress, type PaymentMethodDto } from "@nodedr-restaurant/types";
import { ArrowLeft, CheckCircle2, ChefHat, Pencil, Printer } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { StatusNote, useNoteToast } from "@/components/ui/status-note";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QueryError } from "@/components/ui/query-error";
import { PaymentMethodButtons } from "@/components/pos/payment-method-buttons";
import { CustomerPicker } from "@/components/pos/customer-picker";
import type { Customer } from "@/hooks/use-customers";
import { lookupGiftCard } from "@/hooks/use-gift-cards";
import { CancelOrderDialog, useCanCancelOrders } from "@/components/orders/cancel-order-dialog";
import { EditBillDialog } from "@/components/orders/edit-bill-dialog";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import {
  useBillPreview,
  useCheckoutOrder,
  useOrder,
  type BillPreview,
  type CheckoutResult,
  type CreatedOrder,
} from "@/hooks/use-orders";
import { usePrintKot, usePrintOrderUsb, type PrintJobResult } from "@/hooks/use-print";
import { useDisplaySettings, useWorkstationTerminal } from "@/hooks/use-settings";
import { useCashDrawers } from "@/hooks/use-accounting";
import { api, ApiError } from "@/lib/api";
import { discountSummary, parseMoney, planPayment } from "@/lib/bill";
import { useMoney, useMoneyContext } from "@/hooks/use-money";
import { cn } from "@/lib/utils";
import { publishDisplay } from "@/lib/customer-display";
import { playPaymentReceived } from "@/lib/celebrate";
import { buildUpiUri } from "@/lib/upi";
import { QRCodeSVG } from "qrcode.react";
import { openKotPrint, openReceiptPrint } from "@/lib/print";
import { round2 } from "@/lib/pricing-preview";
import { getCashPaymentIssue } from "@/lib/cash-checkout";
import { settingsSectionHref } from "@/lib/settings-sections";
import {
  CHECKOUT_PANEL_FLOW,
  getCheckoutBalancePresentation,
  getCheckoutAdjustmentsSummary,
  getCheckoutValueSummary,
} from "@/lib/checkout-layout";

const METHODS: PaymentMethodDto[] = ["CASH", "CARD", "UPI", "OTHER"];

const KITCHEN_LABEL: Record<string, string> = {
  NEW: "Waiting for the kitchen",
  ACCEPTED: "Kitchen accepted",
  PREPARING: "Being prepared",
  READY: "Ready to serve",
  SERVED: "Served",
};

/** Re-evaluates a value after the user has stopped changing it for `ms`. */
function useDebounced<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

export function CheckoutPanel({
  order: orderSnapshot,
  branchId,
  initialCustomer = null,
  onDone,
}: {
  order: CreatedOrder;
  branchId: string | null;
  initialCustomer?: Customer | null;
  onDone: () => void;
}) {
  // The order passed in is a snapshot from when it was sent; the live copy
  // carries edits (removed lines, new totals), payments already taken, the
  // kitchen's progress, and a cancel/pay by someone else.
  const { data: live } = useOrder(branchId, orderSnapshot.id);
  const order: CreatedOrder = live
    ? {
        ...orderSnapshot,
        subtotal: live.subtotal,
        taxAmount: live.taxAmount,
        totalAmount: live.totalAmount,
        status: live.status,
      }
    : orderSnapshot;
  const [method, setMethod] = useState<PaymentMethodDto>("CASH");
  const [cashDrawerId, setCashDrawerId] = useState("");
  const [amountText, setAmountText] = useState("");
  // The cashier enters either a percentage or a fixed cash amount; the server
  // prices both the same way (and enforces the cap and the reason rule).
  const [discountMode, setDiscountMode] = useState<"PERCENT" | "FLAT">("PERCENT");
  const [discountValue, setDiscountValue] = useState("0");
  const [discountReason, setDiscountReason] = useState("");
  const [tipAmount, setTipAmount] = useState("0");
  const [pointsToRedeem, setPointsToRedeem] = useState("0");
  const [giftCardCode, setGiftCardCode] = useState("");
  const [giftCardBalance, setGiftCardBalance] = useState<number | null>(null);
  const [checkingGiftCard, setCheckingGiftCard] = useState(false);
  const [splitCount, setSplitCount] = useState("1");
  const [customer, setCustomer] = useState<Customer | null>(initialCustomer);
  const [couponInput, setCouponInput] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState("");
  const [customerSectionOpen, setCustomerSectionOpen] = useState(Boolean(initialCustomer));
  const [adjustmentsSectionOpen, setAdjustmentsSectionOpen] = useState(false);
  const [valueSectionOpen, setValueSectionOpen] = useState(false);
  const [splitSectionOpen, setSplitSectionOpen] = useState(false);
  const checkout = useCheckoutOrder(branchId);
  const cashDrawersQuery = useCashDrawers(branchId);
  const workstation = useWorkstationTerminal();
  const activeCashDrawers = cashDrawersQuery.data?.filter((drawer) => drawer.activeShift) ?? [];
  const configuredDefaultDrawerId = workstation.query.data?.terminal.defaultCashDrawer?.id;
  const effectiveCashDrawerId =
    cashDrawerId ||
    (configuredDefaultDrawerId && activeCashDrawers.some((drawer) => drawer.id === configuredDefaultDrawerId)
      ? configuredDefaultDrawerId
      : "");
  const { note, clear: clearNote, toast } = useNoteToast();
  const canCancelRole = useCanCancelOrders();
  const { data: me } = useCurrentUser();
  const canEditRole = hasPermission(me?.user, "orders.edit");
  const canDiscount = hasPermission(me?.user, "discounts.apply");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const printUsb = usePrintOrderUsb(branchId);
  const printKot = usePrintKot(branchId);
  const onPrinted = (r: PrintJobResult) =>
    r.unsupportedChars?.length
      ? toast.warning(`Sent, but ${r.unsupportedChars.join(" ")} cannot be printed by this printer's code page. Use browser print for the full text.`)
      : toast.success("Sent to the thermal printer");
  // First print sends only tickets not yet printed. If they already went out
  // (e.g. a double tap or retry) the server refuses to print a duplicate and we
  // offer an explicit, REPRINT-stamped copy instead.
  const printKotNow = (reprint: boolean) =>
    printKot.mutate(
      { orderId: order.id, reprint },
      {
        onSuccess: (r) => {
          onPrinted(r);
          if (reprint) toast.success("Reprint sent — marked REPRINT on paper");
        },
        onError: (err) => {
          if (err instanceof ApiError && err.code === "ALREADY_PRINTED") {
            toast.info("The kitchen ticket was already printed", {
              action: { label: "Print a REPRINT", onClick: () => printKotNow(true) },
            });
            return;
          }
          toast.error(err instanceof ApiError ? err.message : "Could not print to the kitchen printer");
        },
      },
    );
  const [completed, setCompleted] = useState<CheckoutResult | null>(null);
  const { data: settings } = useDisplaySettings(branchId);
  // Checkout always presents the currently configured restaurant currency;
  // persisted order/fiscal views use their own snapshots instead.
  const formatCurrency = useMoney();
  const money = useMoneyContext();
  const isUpiSupported =
    (settings?.branch.financialProfile?.currency ?? settings?.restaurant.currency) === "INR" &&
    (settings?.branch.financialProfile?.country ?? settings?.restaurant.defaultCountry ?? settings?.branch.country) === "IN";
  const paymentMethods = isUpiSupported ? METHODS : METHODS.filter((item) => item !== "UPI");

  // What the guest has typed in, as numbers. Once a payment has been taken the
  // server locks the figures, so these stop mattering (and are not sent).
  const adjustments = useMemo(
    () => ({
      ...(discountMode === "PERCENT"
        ? { discountPercent: Math.min(Number(discountValue) || 0, 100) }
        : { discountFlat: Number(discountValue) || 0 }),
      tipAmount: Number(tipAmount) || 0,
      loyaltyPointsToRedeem: Math.max(0, Math.floor(Number(pointsToRedeem) || 0)),
      couponCode: appliedCoupon || undefined,
    }),
    [discountMode, discountValue, tipAmount, pointsToRedeem, appliedCoupon],
  );
  const settled = useDebounced(adjustments);
  // Once any payment is on the bill the server fixes its figures and refuses
  // further adjustments, so none are sent from then on.
  const hasPayments = (live?.payments.length ?? 0) > 0;

  // The server prices the bill: this is the single source for the figures on
  // screen, on the printed bill, and at checkout.
  const billQuery = useBillPreview(
    branchId,
    order.id,
    hasPayments ? {} : settled,
    order.status === "OPEN",
  );
  const bill: BillPreview | undefined = billQuery.data;
  const locked = (bill?.locked ?? false) || hasPayments;
  const repricing = adjustments !== settled;

  // A coupon is checked when applied, so the bill above only ever sees a valid
  // code (or none) and never drops the happy-hour discount on an error.
  const applyCoupon = async () => {
    const code = couponInput.trim();
    if (!code) return setAppliedCoupon("");
    try {
      // Validate this code on its own before adopting it.
      await api.post(`/orders/${order.id}/bill-preview?branchId=${branchId}`, { couponCode: code });
      setAppliedCoupon(code);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not apply coupon");
    }
  };

  const balance = bill?.balanceDue ?? 0;
  const giftCardApplied = giftCardBalance !== null ? round2(Math.min(giftCardBalance, balance)) : 0;
  const remainingDue = round2(balance - giftCardApplied);
  const entered = parseMoney(amountText);
  const plan = planPayment({ remaining: remainingDue, entered, method });
  const cashPaymentIssue =
    method === "CASH" && remainingDue > 0
      ? getCashPaymentIssue({
          workstationLoading: workstation.query.isLoading,
          workstationAvailable: !!workstation.query.data && !workstation.query.isError,
          terminalBranchId: workstation.query.data?.terminal.branchId ?? null,
          branchId,
          drawersLoading: cashDrawersQuery.isLoading,
          drawersFailed: cashDrawersQuery.isError,
          activeDrawerCount: activeCashDrawers.length,
          selectedDrawerId: effectiveCashDrawerId,
          configuredDefaultDrawerId,
        })
      : null;
  const split = Math.max(1, Math.floor(Number(splitCount) || 1));
  const adjustmentsSummary = getCheckoutAdjustmentsSummary({
    discountMode,
    discountValue,
    tipAmount,
    pointsToRedeem: "0",
  });
  const valueSummary = getCheckoutValueSummary({
    couponInput,
    appliedCoupon,
    giftCardCode,
    giftCardBalance,
  });

  const checkGiftCard = async () => {
    if (!giftCardCode) return;
    setCheckingGiftCard(true);
    try {
      const card = await lookupGiftCard(branchId, giftCardCode);
      if (!card) {
        toast.error("No gift card found with that code");
        setGiftCardBalance(null);
        return;
      }
      setGiftCardBalance(Number(card.balance));
    } finally {
      setCheckingGiftCard(false);
    }
  };

  // What the QR asks the guest to pay: the amount being recorded now.
  const upiAmount = plan.valid ? plan.applied : remainingDue;
  const upiVpa = settings?.restaurant.upiVpa;
  const upiName = settings?.restaurant.upiPayeeName || settings?.restaurant.name;
  const upiUri =
    method !== "UPI" || !isUpiSupported || !upiVpa || !(upiAmount > 0)
      ? null
      : buildUpiUri({
          vpa: upiVpa,
          name: upiName,
          amount: upiAmount,
          note: `Order ${order.id.slice(-6).toUpperCase()}`,
          ref: order.id,
        });

  // Mirror the QR to the customer-facing screen while UPI is selected, and
  // clear it again if the cashier switches method.
  useEffect(() => {
    if (completed) return;
    if (upiUri) {
      publishDisplay({ kind: "upi", total: upiAmount, uri: upiUri, payee: upiName || "", money });
    }
  }, [upiUri, upiAmount, upiName, completed]);

  // One id per distinct attempt: a retry after a dropped connection (same
  // payload) reuses it, so the server records the payment once.
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const requestIdFor = (payload: unknown) => {
    const key = JSON.stringify(payload);
    if (attempt.current?.key !== key) {
      attempt.current = { key, id: crypto.randomUUID() };
    }
    return attempt.current.id;
  };

  const handleCheckout = () => {
    if (!bill || repricing) return;
    const payments =
      plan.applied > 0
        ? [
            {
              method,
              amount: plan.applied,
              ...(plan.tendered ? { tendered: plan.tendered } : {}),
            },
          ]
        : [];
    const dto = {
      customerId: customer?.id,
      ...(locked ? {} : settled),
      ...(!locked && Number(discountValue) > 0 && discountReason.trim()
        ? { discountReason: discountReason.trim() }
        : {}),
      giftCardCode: giftCardBalance !== null ? giftCardCode : undefined,
      payments,
      allowPartial: plan.partial || undefined,
      ...(method === "CASH" ? { cashDrawerId: effectiveCashDrawerId || undefined } : {}),
    };
    checkout.mutate(
      { orderId: order.id, dto: { ...dto, requestId: requestIdFor(dto) } },
      {
        onSuccess: (result) => {
          attempt.current = null;
          setAmountText("");
          if (result.settlement.fullyPaid) {
            setCompleted(result);
            publishDisplay({ kind: "paid", total: Number(result.totalAmount), method, money });
            playPaymentReceived(formatCurrency(result.totalAmount));
            toast.success("Payment recorded");
          } else {
            toast.success(
              `Part payment of ${formatCurrency(result.settlement.amountPaid)} recorded — ${formatCurrency(result.settlement.balanceDue)} still due`,
            );
          }
        },
        onError: (err) =>
          toast.error(err instanceof ApiError ? err.message : "Checkout failed"),
      },
    );
  };

  const printBill = () => branchId && openReceiptPrint(order.id, branchId, locked ? {} : settled);
  const printBillThermal = () =>
    printUsb.mutate(
      { orderId: order.id, adjustments: locked ? {} : settled },
      {
        onSuccess: onPrinted,
        onError: (err) =>
          toast.error(err instanceof ApiError ? err.message : "Could not print to the thermal printer"),
      },
    );

  if (completed) {
    const { settlement } = completed;
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
        <StatusNote note={note} onClear={clearNote} className="w-full text-left" />
        <CheckCircle2 className="h-10 w-10 text-success" />
        <p className="text-lg font-semibold text-foreground">
          Order #{order.orderNumber} paid
        </p>
        <p className="text-2xl font-semibold tabular-nums text-foreground">
          {formatCurrency(completed.totalAmount)}
        </p>
        {settlement.changeDue > 0 && (
          <p className="rounded-lg bg-success/10 px-4 py-2 text-lg font-semibold tabular-nums text-success">
            Change due {formatCurrency(settlement.changeDue)}
          </p>
        )}
        {Number(completed.loyaltyDiscountAmount) > 0 && (
          <p className="text-xs text-muted-foreground">
            {completed.loyaltyPointsRedeemed} points redeemed
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <Button
            variant="outline"
            className="h-11"
            onClick={() => branchId && openReceiptPrint(completed.id, branchId)}
          >
            Print receipt (browser)
          </Button>
          <Button
            variant="outline"
            className="h-11"
            disabled={printUsb.isPending}
            onClick={() =>
              printUsb.mutate({ orderId: completed.id, drawer: completed.payments?.some((p) => p.method === "CASH") }, {
                onSuccess: onPrinted,
                onError: (err) =>
                  toast.error(err instanceof ApiError ? err.message : "Could not print to the thermal printer"),
              })
            }
          >
            {printUsb.isPending ? "Printing…" : "Thermal receipt"}
          </Button>
          <Button className="h-11" onClick={onDone}>New order</Button>
        </div>
      </div>
    );
  }

  // Someone else (another terminal) already closed this bill.
  if (order.status === "CANCELLED" || (order.status === "PAID" && !completed)) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
        <StatusNote note={note} onClear={clearNote} className="w-full text-left" />
        <p className="text-sm font-medium text-foreground">
          Order #{order.orderNumber} was {order.status === "CANCELLED" ? "cancelled" : "already paid"}
        </p>
        <p className="text-xs text-muted-foreground">
          {order.status === "CANCELLED"
            ? "The kitchen tickets were withdrawn and the table is free again. The order stays in History."
            : "Nothing more to do here."}
        </p>
        <Button className="h-11" onClick={onDone}>Done</Button>
      </div>
    );
  }

  const kitchen = live ? kitchenProgress(live.kots.map((k) => k.status)) : null;
  const paidSoFar = live?.payments ?? [];
  const partialLabel = `Record partial payment · ${formatCurrency(plan.applied)}`;
  const paymentControls = billQuery.isError && !bill ? (
    <QueryError
      error={billQuery.error}
      what="the bill"
      onRetry={() => void billQuery.refetch()}
      retrying={billQuery.isFetching}
    />
  ) : (
    <>
      {remainingDue > 0 && (
        <section className="flex flex-col gap-2" aria-label="Payment method">
          <Label>Payment method</Label>
          <PaymentMethodButtons methods={paymentMethods} value={method} onChange={setMethod} />
        </section>
      )}

      {remainingDue > 0 && (
        <section className="flex flex-col gap-2" aria-label="Payment amount">
          <Label htmlFor="amount">{method === "CASH" ? "Cash received" : "Amount to pay now"}</Label>
          <Input
            id="amount"
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            className="h-12 text-lg tabular-nums"
            value={amountText}
            placeholder={String(remainingDue)}
            onChange={(e) => setAmountText(e.target.value)}
          />
          {plan.valid && plan.change > 0 && (
            <p className="rounded-lg bg-success/10 px-3 py-2 text-base font-semibold tabular-nums text-success" role="status">
              Change due {formatCurrency(plan.change)}
            </p>
          )}
          {plan.valid && plan.partial && (
            <p className="rounded-lg bg-warning/10 px-3 py-2 text-sm text-warning" role="status">
              Part payment — {formatCurrency(plan.balanceAfter)} will stay due and the table stays open.
            </p>
          )}
          {plan.clamped && (
            <p className="text-xs text-muted-foreground" role="status">
              {method} can only pay the balance ({formatCurrency(remainingDue)}); only that will be charged.
            </p>
          )}
        </section>
      )}

      {method === "UPI" && remainingDue > 0 && (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-border bg-white p-4">
          {upiUri ? (
            <>
              <QRCodeSVG value={upiUri} size={176} level="M" marginSize={1} />
              <p className="text-xs font-medium text-[#17251d]">
                Scan with any UPI app · {formatCurrency(upiAmount)} pre-filled
              </p>
              <p className="text-[11px] text-neutral-500">Also shown on the customer display</p>
            </>
          ) : (
            <p className="text-center text-xs text-neutral-600">
              No UPI id set yet. <Link href={settingsSectionHref("payments")} className="font-medium underline">Add your UPI id in Settings → Tax &amp; payments</Link> to show a payment QR here.
            </p>
          )}
        </div>
      )}
    </>
  );
  const additionalPaymentOptions = !(billQuery.isError && !bill) && (
    <CheckoutSection
      title="Additional payment options"
      summary={split > 1 ? `Split between ${split} guests` : "Split payment"}
      open={splitSectionOpen}
      onOpenChange={setSplitSectionOpen}
    >
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
        <Label htmlFor="split" className="text-xs text-muted-foreground">
          Split between
        </Label>
        <div className="flex items-center gap-2">
          <Input
            id="split"
            type="number"
            min="1"
            value={splitCount}
            onChange={(e) => setSplitCount(e.target.value)}
            className="h-8 w-16 text-center"
          />
          <span className="text-xs text-muted-foreground">guests</span>
        </div>
      </div>
      {split > 1 && bill && (
        <p className="mt-2 text-center text-xs text-muted-foreground">
          {formatCurrency(round2(balance / split))} each — enter each guest&apos;s share as a part
          payment, or collect separately and complete payment once for the whole table.
        </p>
      )}
    </CheckoutSection>
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden" data-checkout-flow={CHECKOUT_PANEL_FLOW.join(",")}>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pr-1">
      <StatusNote note={note} onClear={clearNote} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-2 shrink-0 text-muted-foreground"
          onClick={onDone}
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </Button>
        <div className="flex flex-wrap justify-end gap-2">
          {canEditRole && !locked && (
            <Button type="button" variant="outline" size="sm" onClick={() => setEditOpen(true)}>
              <Pencil className="h-4 w-4" />
              Edit bill
            </Button>
          )}
          {canCancelRole && !locked && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={() => setCancelOpen(true)}
            >
              Cancel order
            </Button>
          )}
        </div>
        <CancelOrderDialog
          branchId={branchId}
          orderId={order.id}
          orderNumber={order.orderNumber}
          open={cancelOpen}
          onOpenChange={setCancelOpen}
        />
        <EditBillDialog branchId={branchId} orderId={order.id} open={editOpen} onOpenChange={setEditOpen} />
      </div>

      <div>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm text-muted-foreground">Order #{order.orderNumber} sent to kitchen</p>
            {kitchen && (
              <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-foreground">
                <ChefHat className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                {KITCHEN_LABEL[kitchen]}
              </p>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={() => branchId && openKotPrint(order.id, branchId)}
          >
            <Printer className="h-4 w-4" />
            KOT (browser)
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            disabled={printKot.isPending}
            onClick={() => printKotNow(false)}
          >
            <Printer className="h-4 w-4" />
            {printKot.isPending ? "Printing…" : "KOT (thermal)"}
          </Button>
          </div>
        </div>
        {!locked && (
          <p className="mt-2 rounded-lg bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
            No need to pay right now — tap <span className="font-medium text-foreground">Back</span> to
            help another table and come bill this one later from here or the Tables page.
          </p>
        )}
      </div>

      {paidSoFar.length > 0 && (
        <div className="rounded-xl border border-border px-3 py-2">
          <p className="text-xs font-medium text-muted-foreground">Payments so far</p>
          <ul className="mt-1 flex flex-col gap-0.5 text-sm">
            {paidSoFar.map((p) => (
              <li key={p.id} className="flex justify-between tabular-nums">
                <span>{p.method}</span>
                <span>{formatCurrency(p.amount)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-muted-foreground">
            Discount, tip and points are locked until this bill is settled.
          </p>
        </div>
      )}

      <div className="space-y-4">{paymentControls}</div>

      <CheckoutSection
        title="Customer and loyalty"
        summary={
          customer
            ? `${customer.name ?? customer.phone} attached${Number(pointsToRedeem) > 0 ? " · Loyalty points selected" : ""}`
            : "Attach a customer or redeem points"
        }
        open={customerSectionOpen}
        onOpenChange={setCustomerSectionOpen}
      >
        <div className="space-y-4">
          <CustomerPicker branchId={branchId} customer={customer} onSelect={setCustomer} />

          {customer && customer.loyaltyPoints > 0 && !locked && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="points">Redeem loyalty points</Label>
                <button
                  type="button"
                  className="text-xs font-medium text-primary hover:underline"
                  onClick={() =>
                    setPointsToRedeem(String(Math.min(customer.loyaltyPoints, Math.floor(bill?.totalDue ?? 0))))
                  }
                >
                  Max ({customer.loyaltyPoints} available)
                </button>
              </div>
              <Input
                id="points"
                type="number"
                min="0"
                max={customer.loyaltyPoints}
                className="h-11"
                value={pointsToRedeem}
                onChange={(e) => setPointsToRedeem(e.target.value)}
              />
            </div>
          )}
        </div>
      </CheckoutSection>

      <CheckoutSection
        title="Discounts and extras"
        summary={adjustmentsSummary}
        open={adjustmentsSectionOpen}
        onOpenChange={setAdjustmentsSectionOpen}
      >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="discount">Discount</Label>
            <div role="group" aria-label="Discount type" className="flex overflow-hidden rounded-lg border border-border text-xs">
              {(["PERCENT", "FLAT"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={discountMode === m}
                  disabled={locked || !canDiscount}
                  onClick={() => {
                    setDiscountMode(m);
                    setDiscountValue("0");
                  }}
                  className={cn(
                    "min-h-8 px-2.5 font-medium transition-colors disabled:opacity-50",
                    discountMode === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary",
                  )}
                >
                  {m === "PERCENT" ? "%" : "Fixed amount"}
                </button>
              ))}
            </div>
          </div>
          <Input
            id="discount"
            type="number"
            min="0"
            max={discountMode === "PERCENT" ? 100 : undefined}
            inputMode="decimal"
            className="h-11"
            value={discountValue}
            disabled={locked || !canDiscount}
            onChange={(e) => setDiscountValue(e.target.value)}
          />
          {canDiscount && !locked && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Discount presets">
              {(discountMode === "PERCENT" ? [5, 10, 15, 20] : [10, 20, 50, 100]).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setDiscountValue(String(v))}
                  className="min-h-8 rounded-full border border-border px-2.5 text-xs text-muted-foreground transition-colors hover:bg-secondary"
                >
                  {discountMode === "PERCENT" ? `${v}%` : formatCurrency(v)}
                </button>
              ))}
            </div>
          )}
          {!canDiscount && (
            <p className="text-[11px] text-muted-foreground">Your role cannot apply discounts.</p>
          )}
          {canDiscount && !locked && Number(discountValue) > 0 && (
            <Input
              aria-label="Discount reason"
              placeholder="Reason for discount"
              maxLength={200}
              className="h-9 text-sm"
              value={discountReason}
              onChange={(e) => setDiscountReason(e.target.value)}
            />
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="tip">Tip</Label>
          <Input
            id="tip"
            type="number"
            min="0"
            className="h-11"
            value={tipAmount}
            disabled={locked}
            onChange={(e) => setTipAmount(e.target.value)}
          />
        </div>
      </div>

      </CheckoutSection>

      <CheckoutSection
        title="Discounts and stored value"
        summary={valueSummary}
        open={valueSectionOpen}
        onOpenChange={setValueSectionOpen}
      >
        <div className="space-y-4">
        {canDiscount && !locked && (
          <div className="flex flex-col gap-2">
          <Label htmlFor="coupon">Coupon code (optional)</Label>
          <div className="flex gap-2">
            <Input
              id="coupon"
              className="h-11"
              value={couponInput}
              onChange={(e) => setCouponInput(e.target.value)}
              placeholder="e.g. SAVE10"
            />
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={!couponInput.trim() && !appliedCoupon}
              onClick={applyCoupon}
            >
              Apply
            </Button>
          </div>
        </div>
        )}

        {!locked && (
          <div className="flex flex-col gap-2">
          <Label htmlFor="gift-card">Gift card code (optional)</Label>
          <div className="flex gap-2">
            <Input
              id="gift-card"
              className="h-11"
              value={giftCardCode}
              onChange={(e) => {
                setGiftCardCode(e.target.value);
                setGiftCardBalance(null);
              }}
              placeholder="e.g. 8A7B629E8EEA"
            />
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={!giftCardCode || checkingGiftCard}
              onClick={checkGiftCard}
            >
              {checkingGiftCard ? "…" : "Check"}
            </Button>
          </div>
          {giftCardBalance !== null && (
            <p className="text-xs text-success">
              Balance {formatCurrency(giftCardBalance)} — applying {formatCurrency(giftCardApplied)}
            </p>
          )}
        </div>
        )}
        </div>
      </CheckoutSection>

      {additionalPaymentOptions}

      </div>
      <div className="flex shrink-0 flex-col gap-3 border-t border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-cream)] pt-3 dark:border-[#31534a] dark:bg-[#102521]">
        {method === "CASH" && remainingDue > 0 && (
          <section className="rounded-[var(--kitchnlive-radius-sm)] border border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-paper)] p-3 dark:border-[#31534a] dark:bg-[#183b35]" aria-label="Cash drawer">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="cash-drawer" className="font-medium">Cash drawer</Label>
              <span className="text-xs text-muted-foreground">An open shift is required</span>
            </div>
            <select id="cash-drawer" className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3 text-sm" value={effectiveCashDrawerId} onChange={(event) => setCashDrawerId(event.target.value)} disabled={cashDrawersQuery.isLoading || activeCashDrawers.length === 0}>
              <option value="">Select an active drawer</option>
              {activeCashDrawers.map((drawer) => <option key={drawer.id} value={drawer.id}>{drawer.name}{drawer.terminalLabel ? ` · ${drawer.terminalLabel}` : ""} · shift open</option>)}
            </select>
            {cashPaymentIssue && <p className="mt-2 text-xs text-destructive" role="status">{cashPaymentIssue}</p>}
            {activeCashDrawers.length === 0 && !cashDrawersQuery.isLoading && !cashDrawersQuery.isError && (
              <Link href="/accounting" className="mt-2 inline-block text-xs font-medium text-primary underline underline-offset-2">Open a cash shift in Accounting</Link>
            )}
          </section>
        )}
        <div className="mb-2 flex items-center justify-between gap-3 rounded-[var(--kitchnlive-radius-sm)] border border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-paper)] px-3 py-2 text-xs dark:border-[#31534a] dark:bg-[#183b35]">
          <span className="font-medium text-[var(--kitchnlive-muted)] dark:text-[#c7d3cd]">Selected payment</span>
          <span className="font-semibold text-[var(--kitchnlive-ink)] dark:text-[var(--kitchnlive-cream)]">{method}</span>
        </div>
        <BillSummary
          bill={bill}
          giftCardApplied={giftCardApplied}
          pending={repricing || billQuery.isFetching}
          formatCurrency={formatCurrency}
          compact
        />

        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={!bill}
            onClick={printBill}
            title="Prints the bill for the guest. Nothing is charged and the table stays open."
          >
            <Printer className="h-4 w-4" />
            Print bill
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={!bill || printUsb.isPending}
            onClick={printBillThermal}
            title="Prints the bill on the thermal printer. Nothing is charged and the cash drawer stays shut."
          >
            <Printer className="h-4 w-4" />
            {printUsb.isPending ? "Printing…" : "Print bill (thermal)"}
          </Button>
        </div>

        <Button
          className="min-h-12 bg-[var(--kitchnlive-green)] text-base text-[var(--kitchnlive-cream)] hover:bg-[var(--kitchnlive-deep-green)]"
          disabled={checkout.isPending || !bill || repricing || !plan.valid || (method === "CASH" && plan.applied > 0 && !!cashPaymentIssue)}
          onClick={handleCheckout}
          title={method === "CASH" && cashPaymentIssue ? cashPaymentIssue : undefined}
        >
          {checkout.isPending
            ? "Processing…"
            : plan.partial
              ? partialLabel
              : plan.change > 0
                ? `Complete payment · change ${formatCurrency(plan.change)}`
                : "Complete payment"}
        </Button>
      </div>
    </div>
  );
}

// The settlement summary: every figure on the printed bill, in the same order.
function BillSummary({
  bill,
  giftCardApplied,
  pending,
  formatCurrency,
  compact = false,
}: {
  bill: BillPreview | undefined;
  giftCardApplied: number;
  pending: boolean;
  formatCurrency: (value: number | string) => string;
  compact?: boolean;
}) {
  if (!bill) {
    return <p className="text-sm text-muted-foreground">Pricing the bill…</p>;
  }
  const source = bill.couponCode
    ? `coupon ${bill.couponCode}`
    : bill.promotionName
      ? bill.promotionName
      : bill.discountType === "FIXED"
        ? "flat discount"
        : null;
  const breakdown = (
    <dl className="flex flex-col gap-1 text-sm">
        <Row label="Subtotal" value={formatCurrency(bill.subtotal)} />
        {bill.discountAmount > 0 && (
          <Row
            label={`Discount${source ? ` (${source})` : ""}`}
            value={`− ${discountSummary(bill.discountPercent, bill.discountAmount, formatCurrency)}`}
            accent
          />
        )}
        <Row label="Tax (included)" value={formatCurrency(bill.taxAmount)} muted />
        {bill.loyaltyDiscountAmount > 0 && (
          <Row
            label={`Loyalty (${bill.loyaltyPointsRedeemed} pts)`}
            value={`− ${formatCurrency(bill.loyaltyDiscountAmount)}`}
            accent
          />
        )}
        {bill.tipAmount > 0 && <Row label="Tip" value={formatCurrency(bill.tipAmount)} />}
        {bill.deliveryFee > 0 && <Row label="Delivery fee" value={formatCurrency(bill.deliveryFee)} />}
    </dl>
  );
  const paymentPresentation = getCheckoutBalancePresentation(bill.balanceDue, bill.amountPaid, giftCardApplied);

  return (
    <div className={cn("rounded-[var(--kitchnlive-radius-sm)] bg-[var(--kitchnlive-paper)]/70 px-3 py-2 dark:bg-[#183b35]/70", pending && "opacity-70")} aria-busy={pending}>
      {!compact && breakdown}
      <div className="mt-2 flex items-center justify-between border-t border-[var(--kitchnlive-border)] pt-2 dark:border-[#31534a]">
        <span className="text-sm font-semibold text-[var(--kitchnlive-ink)] dark:text-[var(--kitchnlive-cream)]">Total due</span>
        <span className="text-lg font-semibold tabular-nums text-[var(--kitchnlive-ink)] dark:text-[var(--kitchnlive-cream)]">{formatCurrency(bill.totalDue)}</span>
      </div>
      {paymentPresentation.showAmountPaid && (
        <dl className="mt-1 flex flex-col gap-1 text-sm">
          <Row label="Paid so far" value={formatCurrency(bill.amountPaid)} />
        </dl>
      )}
      {giftCardApplied > 0 && <Row label="Gift card" value={`− ${formatCurrency(giftCardApplied)}`} accent />}
      <div className="mt-1 flex items-center justify-between">
        <span className="text-sm text-muted-foreground">Balance due</span>
        <span className="text-base font-semibold tabular-nums text-[var(--kitchnlive-green)] dark:text-[var(--kitchnlive-lime)]">
          {formatCurrency(paymentPresentation.balanceDue)}
        </span>
      </div>
      {compact && (
        <details className="mt-2 text-xs text-muted-foreground">
          <summary className="cursor-pointer font-medium text-foreground focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Bill breakdown
          </summary>
          <div className="pt-2">{breakdown}</div>
        </details>
      )}
    </div>
  );
}

function CheckoutSection({
  title,
  summary,
  open,
  onOpenChange,
  children,
}: {
  title: string;
  summary: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <details
      className="rounded-[var(--kitchnlive-radius-sm)] border border-[var(--kitchnlive-border)] bg-[var(--kitchnlive-cream)]/45 dark:border-[#31534a] dark:bg-[#183b35]/45"
      open={open}
      onToggle={(event) => onOpenChange(event.currentTarget.open)}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 py-2.5 outline-none [&::-webkit-details-marker]:hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
        <span className="text-sm font-medium text-foreground">{title}</span>
        <span className="max-w-[58%] truncate text-right text-xs text-muted-foreground">{summary}</span>
      </summary>
      <div className="border-t border-border px-3 py-3">{children}</div>
    </details>
  );
}

function Row({ label, value, accent, muted }: { label: string; value: string; accent?: boolean; muted?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className={muted ? "text-xs text-muted-foreground" : "text-muted-foreground"}>{label}</dt>
      <dd className={`tabular-nums ${accent ? "text-success" : muted ? "text-xs text-muted-foreground" : "text-foreground"}`}>
        {value}
      </dd>
    </div>
  );
}
