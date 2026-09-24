"use client";

import { Download, FileText, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useInvoice } from "@/hooks/use-invoice";
import { usePdfDownload } from "@/hooks/use-pdf-download";
import { orderInvoiceError } from "@/services/invoice.service";
import type { Invoice, InvoiceItem } from "@/types/invoice";
import { fmtINR } from "./order-format";

/**
 * GST Invoice section (Phase 5.7) — READ-ONLY view of the immutable invoice
 * for an order. Mounted on the Staff/Admin order detail page and on the
 * customer's own order page. Shows the frozen stored values — never
 * recalculated from live tax data, never camouflaged. Since Phase 5.11A the
 * issued document can also be downloaded as a PDF (same frozen values); there
 * is still no edit/delete affordance — creation is an internal backend
 * operation only.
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

function fmtPercent(value: string | null): string {
  if (!value) return DASH;
  return `${value.replace(/\.00$/, "")}%`;
}

function isNonZero(value: string | undefined): boolean {
  return value !== undefined && Number(value) !== 0;
}

function taxBreakdown(line: InvoiceItem): string {
  const parts: string[] = [];
  if (isNonZero(line.cgstAmount)) parts.push(`${fmtINR(line.cgstAmount)} CGST`);
  if (isNonZero(line.sgstAmount)) parts.push(`${fmtINR(line.sgstAmount)} SGST`);
  if (isNonZero(line.igstAmount)) parts.push(`${fmtINR(line.igstAmount)} IGST`);
  if (isNonZero(line.cessAmount)) parts.push(`${fmtINR(line.cessAmount)} Cess`);
  const total = `${fmtINR(line.totalTax)} tax`;
  return parts.length > 0 ? `${parts.join(" + ")} · ${total}` : total;
}

export function OrderInvoiceSection({ orderId }: { orderId: string }) {
  const { data: invoice, isLoading, isError, error } = useInvoice(orderId);
  const { downloading, error: downloadError, download } = usePdfDownload();

  if (isLoading) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">GST Invoice</CardTitle>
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
    return (
      <Card className="border-destructive/30">
        <CardContent className="py-4 text-xs text-destructive">
          {orderInvoiceError(error)}
        </CardContent>
      </Card>
    );
  }

  if (!invoice) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">GST Invoice</CardTitle>
          <CardDescription className="text-xs">
            Generated automatically under the pending invoice workflow.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex items-center gap-3 text-sm text-muted-foreground">
          <FileText size={18} />
          <span>No invoice for this order yet. Nothing is fabricated — it appears once issued.</span>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm">GST Invoice {invoice.invoiceNumber}</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={invoice.taxMode === "INCLUSIVE" ? "secondary" : "outline"}>
              {invoice.taxMode === "INCLUSIVE" ? "Inclusive of tax" : "Exclusive of tax"}
            </Badge>
            <Button
              size="sm"
              variant="outline"
              disabled={downloading}
              onClick={() =>
                download({
                  url: `/orders/${orderId}/invoice/pdf`,
                  fallbackFilename: `Invoice-${invoice.invoiceNumber}.pdf`,
                })
              }
            >
              {downloading ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              {downloading ? "Downloading…" : "Download PDF"}
            </Button>
          </div>
        </div>
        {downloadError && <p className="mt-1 text-xs text-destructive">{downloadError}</p>}
        <CardDescription className="text-xs">
          Issued {new Date(invoice.invoiceDate).toLocaleDateString("en-IN")} · FY {invoice.financialYear} ·
          Export-dated {new Date(invoice.createdAt).toLocaleString("en-IN")} — immutable, invoice #{invoice.id}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Sold by</p>
            <div className="space-y-1">
              <Row label="Legal name" value={invoice.sellerLegalName} />
              <Row label="GSTIN" value={invoice.sellerGstin} />
              <Row label="Address" value={[
                invoice.sellerAddressLine1,
                invoice.sellerAddressLine2,
                [invoice.sellerCity, invoice.sellerState, invoice.sellerPincode].filter(Boolean).join(", "),
              ].filter(Boolean).join(", ")} />
              <Row label="State code" value={invoice.sellerStateCode} />
            </div>
          </div>
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Billed to</p>
            <div className="space-y-1">
              <Row label="Full name" value={invoice.buyerFullName} />
              <Row label="GSTIN" value={invoice.buyerGstin} />
              <Row label="Address" value={[
                invoice.buyerAddressLine1,
                invoice.buyerAddressLine2,
                [invoice.buyerCity, invoice.buyerState, invoice.buyerPincode].filter(Boolean).join(", "),
              ].filter(Boolean).join(", ")} />
              <Row label="Place of supply" value={invoice.placeOfSupplyState &&
                `${invoice.placeOfSupplyState} (${invoice.placeOfSupplyStateCode})`} />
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
              {invoice.items.map((line) => (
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
                  <td className="py-2 pr-2 text-right tabular-nums">{fmtPercent(line.gstRate)}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{fmtINR(line.taxableAmount)}</td>
                  <td className="py-2 pr-2 text-right text-xs tabular-nums">{taxBreakdown(line)}</td>
                  <td className="py-2 text-right font-medium tabular-nums">{fmtINR(line.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="space-y-1 border-t pt-2 text-sm">
          <Row label="Gross (pre-tax total)" value={fmtINR(invoice.grossAmount)} mono />
          <Row label="Taxable value" value={fmtINR(invoice.taxableAmount)} mono />
          {isNonZero(invoice.cgstAmount) && <Row label="CGST" value={fmtINR(invoice.cgstAmount)} mono />}
          {isNonZero(invoice.sgstAmount) && <Row label="SGST" value={fmtINR(invoice.sgstAmount)} mono />}
          {isNonZero(invoice.igstAmount) && <Row label="IGST" value={fmtINR(invoice.igstAmount)} mono />}
          {isNonZero(invoice.cessAmount) && <Row label="Cess" value={fmtINR(invoice.cessAmount)} mono />}
          <Row label="Total tax" value={fmtINR(invoice.totalTax)} mono />
          <Row label={`Total (${invoice.currency})`} value={fmtINR(invoice.totalAmount)} mono />
        </div>

        <p className="text-[11px] text-muted-foreground">
          Figures are the stored, engine-calculated values — later rate/profile changes never alter this
          invoice. Tax shown per line as stored.
        </p>
      </CardContent>
    </Card>
  );
}