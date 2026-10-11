"use client";

import type { Invoice, InvoiceItem } from "@/types/invoice";
import type { InvoicePrintFormat } from "@/types/business-profile";

/**
 * Printable invoice (Phase 2.3) — THREE physical layouts over the SAME frozen
 * invoice values:
 *   A4         → full tax invoice sheet (letterhead, HSN/GST columns, signature)
 *   THERMAL_80 → 80mm receipt roll (narrow, monospace, single line per item)
 *   DOT_MATRIX → continuous-stationery plain-text layout
 *
 * Nothing here recalculates anything: every figure comes straight from the
 * stored invoice. This component only CHOOSES how the frozen values are laid
 * out on paper. The print isolation (see globals.css `@media print`) shows only
 * `.invoice-print` while printing, so the app chrome never lands on the bill.
 */

const DASH = "—";

const fmtMoney = (value: string, currency = "INR") => {
  const symbol = currency === "INR" ? "₹" : "";
  return `${symbol}${Number(value).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

const fmtDay = (value: string) => new Date(value).toLocaleDateString("en-IN");

function sellerAddress(invoice: Invoice): string {
  return [
    invoice.sellerAddressLine1,
    invoice.sellerAddressLine2,
    [invoice.sellerCity, invoice.sellerState, invoice.sellerPincode].filter(Boolean).join(", "),
  ]
    .filter(Boolean)
    .join(", ");
}

function buyerAddress(invoice: Invoice): string {
  return [
    invoice.buyerAddressLine1,
    invoice.buyerAddressLine2,
    [invoice.buyerCity, invoice.buyerState, invoice.buyerPincode].filter(Boolean).join(", "),
  ]
    .filter(Boolean)
    .join(", ");
}

function taxCell(line: InvoiceItem): string {
  const parts: string[] = [];
  const add = (v: string, label: string) => {
    if (v && Number(v) !== 0) parts.push(`${label} ${fmtMoney(v)}`);
  };
  add(line.cgstAmount, "CGST");
  add(line.sgstAmount, "SGST");
  add(line.igstAmount, "IGST");
  add(line.cessAmount, "Cess");
  return parts.length > 0 ? parts.join(", ") : `${fmtMoney(line.totalTax)} tax`;
}

function Totals({ invoice, compact }: { invoice: Invoice; compact?: boolean }) {
  const rows: Array<[string, string]> = [
    ["Taxable value", fmtMoney(invoice.taxableAmount, invoice.currency)],
  ];
  if (Number(invoice.cgstAmount) !== 0) rows.push(["CGST", fmtMoney(invoice.cgstAmount, invoice.currency)]);
  if (Number(invoice.sgstAmount) !== 0) rows.push(["SGST", fmtMoney(invoice.sgstAmount, invoice.currency)]);
  if (Number(invoice.igstAmount) !== 0) rows.push(["IGST", fmtMoney(invoice.igstAmount, invoice.currency)]);
  if (Number(invoice.cessAmount) !== 0) rows.push(["Cess", fmtMoney(invoice.cessAmount, invoice.currency)]);
  rows.push(["Total tax", fmtMoney(invoice.totalTax, invoice.currency)]);
  rows.push(["Total", fmtMoney(invoice.totalAmount, invoice.currency)]);
  return (
    <div className={compact ? "mt-2 text-[11px]" : "mt-4 ml-auto w-full max-w-xs text-sm"}>
      {rows.map(([label, value]) => {
        const isTotal = label === "Total";
        return (
          <div
            key={label}
            className={`flex justify-between gap-4 ${isTotal ? "border-t pt-1 font-semibold" : ""}`}
          >
            <span className="text-muted-foreground">{label}</span>
            <span className="tabular-nums">{value}</span>
          </div>
        );
      })}
    </div>
  );
}

function A4Layout({ invoice }: { invoice: Invoice }) {
  return (
    <div className="invoice-print invoice-print--a4 mx-auto w-[190mm] bg-white p-6 text-[12px] text-black">
      <header className="flex items-start justify-between border-b-2 border-black pb-3">
        <div>
          <h1 className="text-lg font-bold">{invoice.sellerLegalName ?? "Seller"}</h1>
          {invoice.sellerTradeName && <p className="text-sm">{invoice.sellerTradeName}</p>}
          <p className="whitespace-pre-line">{sellerAddress(invoice) || DASH}</p>
          <p>
            GSTIN: {invoice.sellerGstin ?? DASH}
            {invoice.sellerStateCode ? ` · State code: ${invoice.sellerStateCode}` : ""}
          </p>
        </div>
        <div className="text-right">
          <p className="text-base font-bold uppercase">Tax Invoice</p>
          <p className="font-medium">{invoice.invoiceNumber}</p>
          <p>Date: {fmtDay(invoice.invoiceDate)}</p>
          <p>FY: {invoice.financialYear}</p>
        </div>
      </header>

      <section className="mt-3 grid grid-cols-2 gap-4">
        <div>
          <p className="font-semibold uppercase">Billed to</p>
          <p>{invoice.buyerBusinessName ?? invoice.buyerFullName ?? DASH}</p>
          <p className="whitespace-pre-line">{buyerAddress(invoice) || DASH}</p>
          <p>GSTIN: {invoice.buyerGstin ?? DASH}</p>
        </div>
        <div>
          <p className="font-semibold uppercase">Place of supply</p>
          <p>
            {invoice.placeOfSupplyState
              ? `${invoice.placeOfSupplyState} (${invoice.placeOfSupplyStateCode ?? DASH})`
              : DASH}
          </p>
          <p className="mt-2 font-semibold uppercase">Tax mode</p>
          <p>{invoice.taxMode === "INCLUSIVE" ? "Inclusive of tax" : "Exclusive of tax"}</p>
        </div>
      </section>

      <table className="mt-4 w-full border-collapse border border-black text-[11px]">
        <thead>
          <tr className="bg-gray-100">
            <th className="border border-black px-1 py-1 text-left">#</th>
            <th className="border border-black px-1 py-1 text-left">Description</th>
            <th className="border border-black px-1 py-1 text-left">HSN</th>
            <th className="border border-black px-1 py-1 text-right">Qty</th>
            <th className="border border-black px-1 py-1 text-right">Rate</th>
            <th className="border border-black px-1 py-1 text-right">GST</th>
            <th className="border border-black px-1 py-1 text-right">Taxable</th>
            <th className="border border-black px-1 py-1 text-left">Tax</th>
            <th className="border border-black px-1 py-1 text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          {invoice.items.map((line, idx) => (
            <tr key={line.id}>
              <td className="border border-black px-1 py-1">{idx + 1}</td>
              <td className="border border-black px-1 py-1">
                {line.medicineName}
                <span className="block text-[10px]">
                  {line.manufacturerName} · {line.packSize}
                </span>
              </td>
              <td className="border border-black px-1 py-1">{line.hsnCode ?? DASH}</td>
              <td className="border border-black px-1 py-1 text-right tabular-nums">{line.quantity}</td>
              <td className="border border-black px-1 py-1 text-right tabular-nums">
                {fmtMoney(line.unitPrice, invoice.currency)}
              </td>
              <td className="border border-black px-1 py-1 text-right tabular-nums">
                {line.gstRate ? `${line.gstRate.replace(/\.00$/, "")}%` : DASH}
              </td>
              <td className="border border-black px-1 py-1 text-right tabular-nums">
                {fmtMoney(line.taxableAmount, invoice.currency)}
              </td>
              <td className="border border-black px-1 py-1 text-[10px]">{taxCell(line)}</td>
              <td className="border border-black px-1 py-1 text-right font-medium tabular-nums">
                {fmtMoney(line.lineTotal, invoice.currency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <Totals invoice={invoice} />

      <footer className="mt-8 flex items-end justify-between text-[11px]">
        <p>This is a computer-generated invoice. Figures are the stored values at issue time.</p>
        <div className="text-center">
          <div className="mt-6 border-t border-black px-8 pt-1">Authorised signatory</div>
        </div>
      </footer>
    </div>
  );
}

function ThermalLayout({ invoice }: { invoice: Invoice }) {
  return (
    <div className="invoice-print invoice-print--thermal mx-auto w-[72mm] bg-white p-2 font-mono text-[10px] leading-tight text-black">
      <div className="text-center">
        <p className="text-[12px] font-bold">{invoice.sellerLegalName ?? "Seller"}</p>
        {invoice.sellerTradeName && <p>{invoice.sellerTradeName}</p>}
        <p className="whitespace-pre-line">{sellerAddress(invoice) || DASH}</p>
        <p>GSTIN: {invoice.sellerGstin ?? DASH}</p>
        <p className="mt-1 font-bold uppercase">Tax Invoice</p>
        <p>{invoice.invoiceNumber}</p>
        <p>{fmtDay(invoice.invoiceDate)}</p>
      </div>
      <div className="my-1 border-t border-dashed border-black" />
      <p>Buyer: {invoice.buyerBusinessName ?? invoice.buyerFullName ?? DASH}</p>
      <p className="whitespace-pre-line">{buyerAddress(invoice) || DASH}</p>
      <div className="my-1 border-t border-dashed border-black" />
      {invoice.items.map((line) => (
        <div key={line.id} className="mb-1">
          <p className="font-semibold">{line.medicineName}</p>
          <div className="flex justify-between">
            <span>
              {line.quantity} x {fmtMoney(line.unitPrice, invoice.currency)}
            </span>
            <span className="tabular-nums">{fmtMoney(line.lineTotal, invoice.currency)}</span>
          </div>
          {line.gstRate && (
            <div className="flex justify-between text-[9px]">
              <span>GST {line.gstRate.replace(/\.00$/, "")}%</span>
              <span className="tabular-nums">{fmtMoney(line.totalTax, invoice.currency)}</span>
            </div>
          )}
        </div>
      ))}
      <div className="my-1 border-t border-dashed border-black" />
      <Totals invoice={invoice} compact />
      <div className="my-1 border-t border-dashed border-black" />
      <p className="text-center">Thank you. Computer-generated invoice.</p>
    </div>
  );
}

function DotMatrixLayout({ invoice }: { invoice: Invoice }) {
  return (
    <div className="invoice-print invoice-print--dot mx-auto w-[190mm] bg-white p-4 font-mono text-[11px] text-black">
      <div className="text-center">
        <p className="font-bold">{invoice.sellerLegalName ?? "Seller"}</p>
        <p>{sellerAddress(invoice) || DASH}</p>
        <p>
          GSTIN: {invoice.sellerGstin ?? DASH} | State: {invoice.sellerStateCode ?? DASH}
        </p>
        <p className="mt-1 font-bold">TAX INVOICE</p>
      </div>
      <p>{`==============================================================`}</p>
      <div className="flex justify-between">
        <span>{`Invoice : ${invoice.invoiceNumber}`}</span>
        <span>{`Date : ${fmtDay(invoice.invoiceDate)}`}</span>
      </div>
      <p>{`Buyer   : ${invoice.buyerBusinessName ?? invoice.buyerFullName ?? DASH}`}</p>
      <p>{`GSTIN   : ${invoice.buyerGstin ?? DASH}`}</p>
      <p>{`==============================================================`}</p>
      <div className="grid grid-cols-[3ch_1fr_8ch_6ch_10ch_10ch] gap-1 font-bold">
        <span>#</span>
        <span>Description</span>
        <span className="text-right">Qty</span>
        <span className="text-right">Rate</span>
        <span className="text-right">Taxable</span>
        <span className="text-right">Total</span>
      </div>
      <p>{`--------------------------------------------------------------`}</p>
      {invoice.items.map((line, idx) => (
        <div
          key={line.id}
          className="grid grid-cols-[3ch_1fr_8ch_6ch_10ch_10ch] gap-1"
        >
          <span>{idx + 1}</span>
          <span className="truncate">{line.medicineName}</span>
          <span className="text-right tabular-nums">{line.quantity}</span>
          <span className="text-right tabular-nums">
            {Number(line.unitPrice).toFixed(2)}
          </span>
          <span className="text-right tabular-nums">
            {Number(line.taxableAmount).toFixed(2)}
          </span>
          <span className="text-right tabular-nums">{Number(line.lineTotal).toFixed(2)}</span>
        </div>
      ))}
      <p>{`==============================================================`}</p>
      <div className="ml-auto w-48">
        <div className="flex justify-between">
          <span>Taxable</span>
          <span className="tabular-nums">{Number(invoice.taxableAmount).toFixed(2)}</span>
        </div>
        <div className="flex justify-between">
          <span>Tax</span>
          <span className="tabular-nums">{Number(invoice.totalTax).toFixed(2)}</span>
        </div>
        <div className="flex justify-between font-bold">
          <span>TOTAL</span>
          <span className="tabular-nums">{Number(invoice.totalAmount).toFixed(2)}</span>
        </div>
      </div>
      <p className="mt-2 text-center">*** Computer-generated invoice ***</p>
    </div>
  );
}

const FORMAT_LABELS: Record<InvoicePrintFormat, string> = {
  A4: "A4 sheet",
  THERMAL_80: "80mm thermal",
  DOT_MATRIX: "Dot matrix",
};

export function PrintableInvoice({
  invoice,
  format,
}: {
  invoice: Invoice;
  format: InvoicePrintFormat;
}) {
  return (
    <div className={`invoice-print-root invoice-format--${format}`} data-format={FORMAT_LABELS[format]}>
      {format === "THERMAL_80" ? (
        <ThermalLayout invoice={invoice} />
      ) : format === "DOT_MATRIX" ? (
        <DotMatrixLayout invoice={invoice} />
      ) : (
        <A4Layout invoice={invoice} />
      )}
    </div>
  );
}
