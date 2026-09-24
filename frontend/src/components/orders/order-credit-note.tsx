"use client";

import { Download, Loader2, ReceiptText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useCreditNote } from "@/hooks/use-credit-note";
import { usePdfDownload } from "@/hooks/use-pdf-download";
import { creditNoteError } from "@/services/credit-note.service";
import type { CreditNoteItem } from "@/types/credit-note";
import { fmtINR } from "./order-format";

/**
 * Credit Note section (Phase 5.9 backend + Phase 5.11A frontend) — READ-ONLY
 * view of the immutable credit note for an order. Mounted on the Staff/Admin
 * order detail page and on the customer's own order page.
 *
 * The stored document is shown and downloadable exactly as issued — the values
 * are verbatim reversals of the frozen invoice, never recalculated. When no
 * credit note exists (200 null) or the read is not permitted, this section
 * renders nothing; there is no edit/delete/void affordance.
 */

const DASH = "—";

function Row({ label, value, mono }: { label: string; value: string | null | undefined; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className={`font-medium break-words text-right ${mono ? "tabular-nums" : ""}`}>
        {value && value.trim() ? value : DASH}
      </span>
    </div>
  );
}

function isNonZero(value: string | undefined): boolean {
  return value !== undefined && Number(value) !== 0;
}

export function OrderCreditNoteSection({ orderId }: { orderId: string }) {
  const { data: creditNote, isLoading, isError, error } = useCreditNote(orderId);
  const { downloading, error: downloadError, download } = usePdfDownload();

  if (isLoading) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Credit Note</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            <div className="h-4 bg-muted rounded animate-pulse" />
            <div className="h-4 bg-muted rounded animate-pulse" />
          </div>
        </CardContent>
      </Card>
    );
  }

  if (isError) {
    const status = (error as { response?: { status?: number } } | undefined)?.response?.status;
    // Missing order / not yours / without permission → nothing to show for this section.
    if (status === 401 || status === 403 || status === 404) {
      return null;
    }
    return (
      <Card className="border-destructive/30">
        <CardContent className="py-4 text-xs text-destructive">
          {creditNoteError(error)}
        </CardContent>
      </Card>
    );
  }

  if (!creditNote) {
    return null;
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <ReceiptText size={16} className="text-muted-foreground" />
            Credit Note {creditNote.creditNoteNumber}
          </CardTitle>
          <Button
            size="sm"
            variant="outline"
            disabled={downloading}
            onClick={() =>
              download({
                url: `/orders/${orderId}/credit-note/pdf`,
                fallbackFilename: `CreditNote-${creditNote.creditNoteNumber}.pdf`,
              })
            }
          >
            {downloading ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
            {downloading ? "Downloading…" : "Download PDF"}
          </Button>
        </div>
        <CardDescription className="text-xs">
          Issued {new Date(creditNote.issuedAt).toLocaleDateString("en-IN")} · FY {creditNote.financialYear} ·
          {creditNote.reason}
        </CardDescription>
        {downloadError && <p className="mt-1 text-xs text-destructive">{downloadError}</p>}
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Obverse of invoice</p>
            <div className="space-y-1">
              <Row label="Original invoice" value={creditNote.originalInvoiceNumber} mono />
              <Row label="Original date" value={new Date(creditNote.originalInvoiceDate).toLocaleDateString("en-IN")} />
              <Row label="Collector" value={creditNote.buyerFullName} />
              <Row label="Collector GSTIN" value={creditNote.buyerGstin} />
            </div>
          </div>
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Seller</p>
            <div className="space-y-1">
              <Row label="Legal name" value={creditNote.sellerLegalName} />
              <Row label="GSTIN" value={creditNote.sellerGstin} />
              <Row label="Address" value={[
                creditNote.sellerAddressLine1,
                creditNote.sellerAddressLine2,
                [creditNote.sellerCity, creditNote.sellerState, creditNote.sellerPincode].filter(Boolean).join(", "),
              ].filter(Boolean).join(", ")} />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="pb-2 font-medium">Item</th>
                <th className="pb-2 font-medium">HSN</th>
                <th className="pb-2 text-right font-medium">Qty</th>
                <th className="pb-2 text-right font-medium">Rate</th>
                <th className="pb-2 text-right font-medium">GST</th>
                <th className="pb-2 text-right font-medium">Taxable</th>
                <th className="pb-2 text-right font-medium">Tax</th>
                <th className="pb-2 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {creditNote.items.map((line: CreditNoteItem) => (
                <tr key={line.id} className="border-b last:border-b-0">
                  <td className="py-2 pr-2">
                    <span className="font-medium">{line.medicineName}</span>
                    <span className="block text-xs text-muted-foreground">
                      {line.manufacturerName} · {line.packSize}
                    </span>
                  </td>
                  <td className="py-2 pr-2 text-xs tabular-nums">{line.hsnCode ?? DASH}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{line.quantity}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{fmtINR(line.unitPrice)}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">
                    {line.gstRate ? `${line.gstRate.replace(/\.00$/, "")}%` : DASH}
                  </td>
                  <td className="py-2 pr-2 text-right tabular-nums">{fmtINR(line.taxableAmount)}</td>
                  <td className="py-2 pr-2 text-right text-xs tabular-nums">{fmtINR(line.totalTax)}</td>
                  <td className="py-2 text-right font-medium tabular-nums">{fmtINR(line.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="space-y-1 border-t pt-2 text-sm">
          <Row label="Gross (pre-tax total)" value={fmtINR(creditNote.grossAmount)} mono />
          <Row label="Taxable value" value={fmtINR(creditNote.taxableAmount)} mono />
          {isNonZero(creditNote.cgstAmount) && <Row label="CGST reversed" value={fmtINR(creditNote.cgstAmount)} mono />}
          {isNonZero(creditNote.sgstAmount) && <Row label="SGST reversed" value={fmtINR(creditNote.sgstAmount)} mono />}
          {isNonZero(creditNote.igstAmount) && <Row label="IGST reversed" value={fmtINR(creditNote.igstAmount)} mono />}
          {isNonZero(creditNote.cessAmount) && <Row label="Cess reversed" value={fmtINR(creditNote.cessAmount)} mono />}
          <Row label="Total tax reversed" value={fmtINR(creditNote.totalTax)} mono />
          <Row label={`Credited (${creditNote.currency})`} value={fmtINR(creditNote.totalAmount)} mono />
        </div>

        <p className="text-[11px] text-muted-foreground">
          Amplitudes are the stored, engine-frozen values from the original invoice, copied verbatim — nothing is
          recalculated on read.
        </p>
      </CardContent>
    </Card>
  );
}