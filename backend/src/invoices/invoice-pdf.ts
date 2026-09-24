/**
 * Invoice → PdfDocumentData builder (Phase 5.10).
 *
 * PURE function: maps the FROZEN stored Invoice (with items) onto the flattened
 * display contract. It performs ZERO recalculation — money cells are formatted
 * with pdf-format helpers, never re-added; identities are the stored lines,
 * never re-read. A missing optional field simply drops its line.
 */
import { PdfDocumentData, RowSpec } from "../pdf/pdf-types";
import { formatMoney } from "../pdf/pdf-format";
import { FINANCIAL_COLUMNS, joinAddress, lineTaxSummary } from "../pdf/pdf-document";

export interface InvoiceLineForPdf {
  medicineName: string;
  manufacturerName: string;
  packSize: string;
  hsnCode: string | null;
  quantity: number;
  unitPrice: number | string;
  gstRate: number | string | null;
  cessRate: number | string | null;
  taxability: string;
  taxableAmount: number | string;
  cgstAmount: number | string;
  sgstAmount: number | string;
  igstAmount: number | string;
  cessAmount: number | string;
  totalTax: number | string;
  lineTotal: number | string;
}

export interface InvoiceForPdf {
  invoiceNumber: string;
  invoiceDate: Date;
  financialYear: string;
  taxMode: string;
  currency: string;
  sellerLegalName: string | null;
  sellerTradeName: string | null;
  sellerGstin: string | null;
  sellerPan: string | null;
  sellerAddressLine1: string | null;
  sellerAddressLine2: string | null;
  sellerCity: string | null;
  sellerState: string | null;
  sellerPincode: string | null;
  buyerFullName: string | null;
  buyerBusinessName: string | null;
  buyerGstin: string | null;
  buyerEmail: string | null;
  buyerPhone: string | null;
  buyerAddressLine1: string | null;
  buyerAddressLine2: string | null;
  buyerCity: string | null;
  buyerState: string | null;
  buyerPincode: string | null;
  placeOfSupplyState: string | null;
  placeOfSupplyStateCode: string | null;
  grossAmount: number | string;
  taxableAmount: number | string;
  cgstAmount: number | string;
  sgstAmount: number | string;
  igstAmount: number | string;
  cessAmount: number | string;
  totalTax: number | string;
  totalAmount: number | string;
  items: InvoiceLineForPdf[];
}

export function buildInvoicePdfData(invoice: InvoiceForPdf): PdfDocumentData {
  const sellerLines = [
    invoice.sellerLegalName,
    invoice.sellerTradeName ? `Trade Name: ${invoice.sellerTradeName}` : null,
    invoice.sellerGstin ? `GSTIN: ${invoice.sellerGstin}` : null,
    invoice.sellerPan ? `PAN: ${invoice.sellerPan}` : null,
    joinAddress(
      invoice.sellerAddressLine1,
      invoice.sellerAddressLine2,
      invoice.sellerCity,
      joinAddress(invoice.sellerState, invoice.sellerPincode),
    ),
  ].filter((line): line is string => !!line && line.trim().length > 0);

  const buyerLines = [
    invoice.buyerBusinessName ?? invoice.buyerFullName,
    invoice.buyerBusinessName && invoice.buyerFullName ? `Attn: ${invoice.buyerFullName}` : null,
    invoice.buyerGstin ? `GSTIN: ${invoice.buyerGstin}` : null,
    joinAddress(
      invoice.buyerAddressLine1,
      invoice.buyerAddressLine2,
      invoice.buyerCity,
      joinAddress(invoice.buyerState, invoice.buyerPincode),
    ),
    invoice.buyerEmail ? `Email: ${invoice.buyerEmail}` : null,
    invoice.buyerPhone ? `Phone: ${invoice.buyerPhone}` : null,
  ].filter((line): line is string => !!line && line.trim().length > 0);

  const posLines = [
    invoice.placeOfSupplyState ?? (invoice.placeOfSupplyStateCode ? `State Code ${invoice.placeOfSupplyStateCode}` : null),
    invoice.placeOfSupplyState && invoice.placeOfSupplyStateCode ? `State Code: ${invoice.placeOfSupplyStateCode}` : null,
  ].filter((line): line is string => !!line && line.trim().length > 0);

  const rows: RowSpec[] = invoice.items.map((line, index) => {
    const summary = lineTaxSummary(line.gstRate, line.cessRate, line.taxability);
    const sub = [line.manufacturerName, line.packSize, summary]
      .map((part) => (part ?? "").trim())
      .filter((part) => part.length > 0)
      .join(" · ");
    return {
      cells: [
        String(index + 1),
        line.medicineName,
        line.hsnCode ?? "—",
        String(line.quantity),
        formatMoney(line.unitPrice),
        formatMoney(line.taxableAmount),
        formatMoney(line.cgstAmount),
        formatMoney(line.sgstAmount),
        formatMoney(line.igstAmount),
        formatMoney(line.cessAmount),
        formatMoney(line.lineTotal),
      ],
      sub: sub || null,
    };
  });

  return {
    title: "TAX INVOICE",
    subtitle: `GST Invoice · Financial Year ${invoice.financialYear}`,
    documentNumberLabel: "Invoice No",
    documentNumber: invoice.invoiceNumber,
    documentDateLabel: "Invoice Date",
    documentDate: invoice.invoiceDate,
    meta: [
      { label: "Financial Year", value: invoice.financialYear },
      { label: "Tax Mode", value: invoice.taxMode === "INCLUSIVE" ? "INCLUSIVE" : "EXCLUSIVE" },
      { label: "Currency", value: invoice.currency },
    ],
    seller: { title: "Seller", lines: sellerLines },
    buyer: { title: "Buyer", lines: buyerLines },
    pos: { title: "Place of Supply", lines: posLines },
    columns: FINANCIAL_COLUMNS,
    rows,
    totals: [
      { label: "Gross Amount", value: formatMoney(invoice.grossAmount) },
      { label: "Taxable Amount", value: formatMoney(invoice.taxableAmount) },
      { label: "CGST", value: formatMoney(invoice.cgstAmount) },
      { label: "SGST", value: formatMoney(invoice.sgstAmount) },
      { label: "IGST", value: formatMoney(invoice.igstAmount) },
      { label: "Cess", value: formatMoney(invoice.cessAmount) },
      { label: "Total Tax", value: formatMoney(invoice.totalTax) },
    ],
    grandTotalLabel: "Grand Total",
    grandTotal: formatMoney(invoice.totalAmount),
    footnote: "This is a system-generated tax invoice and does not require a signature or stamp.",
    footerNote: `Seller: ${invoice.sellerLegalName ?? ""} · GSTIN: ${invoice.sellerGstin ?? "—"}`,
  };
}