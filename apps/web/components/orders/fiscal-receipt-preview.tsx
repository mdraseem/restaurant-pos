"use client";

import { Printer, ReceiptText } from "lucide-react";
import { useMemo, useState } from "react";
import { useFiscalDocument, useFiscalDocuments } from "@/hooks/use-orders";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  formatMinorMoney,
  formatSnapshotMoney,
  receiptIdentity,
  issuedFiscalDocumentId,
  receiptLineAmounts,
  receiptPaperClass,
  receiptPaymentSummary,
  type ReceiptPaperWidth,
  validateReceiptSnapshot,
} from "@/lib/fiscal-receipt";
import { ApiError } from "@/lib/api";

export function FiscalReceiptPreview({ branchId, orderId }: { branchId: string | null; orderId: string }) {
  const [open, setOpen] = useState(false);
  const [width, setWidth] = useState<ReceiptPaperWidth>("80");
  const [isPrinting, setIsPrinting] = useState(false);
  const documents = useFiscalDocuments(open ? branchId : null, open ? orderId : null);
  const documentId = issuedFiscalDocumentId(documents.data);
  const document = useFiscalDocument(open ? branchId : null, open ? orderId : null, documentId);
  const identity = useMemo(() => receiptIdentity(document.data?.headerSnapshot), [document.data?.headerSnapshot]);
  const payments = useMemo(
    () => receiptPaymentSummary(document.data?.paymentSnapshot, document.data?.currency ?? "", document.data?.locale),
    [document.data?.paymentSnapshot, document.data?.currency, document.data?.locale],
  );
  const validation = useMemo(
    () => document.data ? validateReceiptSnapshot(document.data) : null,
    [document.data],
  );
  const failedRequest = documents.error ?? document.error;
  const requestMessage = failedRequest instanceof ApiError && failedRequest.status === 403
    ? "You do not have access to this branch's fiscal document."
    : "The fiscal document could not be loaded. Check the connection and try again.";

  function printReceipt() {
    if (!validation?.printable || isPrinting) return;
    setIsPrinting(true);
    const complete = () => setIsPrinting(false);
    window.addEventListener("afterprint", complete, { once: true });
    try {
      window.print();
    } catch {
      complete();
    }
  }

  function retryLoad() {
    if (documents.error) void documents.refetch();
    else void document.refetch();
  }

  return <>
    <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
      <ReceiptText className="mr-2 h-4 w-4" /> Fiscal receipt
    </Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto print:max-h-none print:max-w-none print:border-0 print:p-0">
        <DialogHeader className="print:hidden">
          <DialogTitle>Fiscal receipt</DialogTitle>
          <DialogDescription>Generated from the issued financial snapshot.</DialogDescription>
        </DialogHeader>
        <div className="print:hidden flex items-center justify-between gap-2">
          <div className="flex gap-1" aria-label="Receipt paper width">
            {(["58", "80"] as const).map((paper) => <Button key={paper} size="sm" variant={width === paper ? "default" : "outline"} onClick={() => setWidth(paper)}>{paper} mm</Button>)}
          </div>
          <Button size="sm" onClick={printReceipt} disabled={!validation?.printable || isPrinting}>
            <Printer className="mr-2 h-4 w-4" />{isPrinting ? "Printing…" : "Print"}
          </Button>
        </div>
        {documents.isLoading || document.isLoading ? <p className="py-12 text-center text-sm text-muted-foreground">Loading issued receipt…</p> : failedRequest ? <div role="alert" className="space-y-3 py-8 text-sm text-destructive"><p>{requestMessage}</p><Button type="button" size="sm" variant="outline" onClick={retryLoad}>Try again</Button></div> : !documentId || !document.data ? <p className="py-12 text-center text-sm text-muted-foreground">No issued fiscal document is available for this paid order. It may be a legacy sale created before fiscal receipts were enabled.</p> : !validation?.printable ? <p role="alert" className="py-8 text-sm text-destructive">{validation?.message}</p> : (
          <article data-paper-width={width} className={`fiscal-receipt mx-auto w-full bg-white p-4 font-mono text-xs text-black ${receiptPaperClass(width)}`}>
            <header className="border-b border-dashed border-black pb-3 text-center">
              {identity.restaurantName && <h1 className="text-sm font-bold">{identity.restaurantName}</h1>}
              {identity.branchName && <p>{identity.branchName}</p>}
              {!identity.restaurantName && !identity.branchName && <p className="text-[10px]">Issuer details were not captured in this historic snapshot.</p>}
              <p className="mt-2">{document.data.documentNumber ?? `Document ID ${document.data.id}`}</p><p>{document.data.issuedAt ? new Date(document.data.issuedAt).toLocaleString(document.data.locale, { timeZone: document.data.timezone }) : "Issued"}</p>
              <p>{identity.orderReference ? `Order ${identity.orderReference}` : `Order ID ${document.data.orderId}`}</p>
            </header>
            <div className="divide-y divide-dashed divide-black">
              {document.data.lines.map((line) => {
                const amounts = receiptLineAmounts(line.adjustmentSnapshot);
                return <div key={line.id} className="py-2"><div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2"><span className="min-w-0 break-words whitespace-normal leading-4">{line.quantity} × {line.nameSnapshot}</span><span className="shrink-0 text-right tabular-nums">{formatSnapshotMoney(line.grossAmount, document.data.currency, document.data.locale)}</span></div>{amounts?.discountMinor ? <p className="mt-1 break-words text-[10px] leading-3">Original {formatMinorMoney(amounts.originalGrossMinor, document.data.currency, document.data.locale)} · Discount allocation −{formatMinorMoney(amounts.discountMinor, document.data.currency, document.data.locale)}</p> : null}</div>;
              })}
            </div>
            <dl className="mt-3 space-y-1 border-t border-dashed border-black pt-3"><div className="flex justify-between gap-2"><dt>Original gross</dt><dd className="shrink-0 tabular-nums">{formatSnapshotMoney(document.data.subtotalAmount, document.data.currency, document.data.locale)}</dd></div><div className="flex justify-between gap-2"><dt>Discounts</dt><dd className="shrink-0 tabular-nums">−{formatSnapshotMoney(document.data.discountAmount, document.data.currency, document.data.locale)}</dd></div><div className="flex justify-between gap-2"><dt>Tax ({document.data.taxRegime.replaceAll("_", " ")})</dt><dd className="shrink-0 tabular-nums">{formatSnapshotMoney(document.data.taxAmount, document.data.currency, document.data.locale)}</dd></div><div className="flex justify-between gap-2 text-sm font-bold"><dt>Total payable</dt><dd className="shrink-0 tabular-nums">{formatSnapshotMoney(document.data.totalAmount, document.data.currency, document.data.locale)}</dd></div></dl>
            {payments.length > 0 && <div className="mt-3 border-t border-dashed border-black pt-3"><p className="font-bold">Payments</p>{payments.map((payment, index) => <p key={`${payment.method}-${index}`} className="flex justify-between gap-2"><span className="min-w-0 break-words">{payment.method}</span><span className="shrink-0 tabular-nums">{payment.amount}</span></p>)}</div>}
            {validation.warnings.map((warning) => <p key={warning} className="mt-3 border-t border-dashed border-black pt-3 text-[10px] leading-3">{warning}</p>)}
          </article>
        )}
      </DialogContent>
    </Dialog>
  </>;
}
