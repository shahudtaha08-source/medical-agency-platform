/**
 * Credit Note → PdfDocumentData builder (Phase 5.10).
 *
 * PURE function: maps the FROZEN stored CreditNote (with items) onto the
 * flattened display contract. The credit note REVERSES the original invoice
 * verbatim — every amount below is formatted from the stored row, never
 * re-added, and never recomputed from the invoice/payment.
 */
import { PdfDocumentData, RowSpec } from "../pdf/pdf-types";
import { formatMoney, formatDate } from "../pdf/pdf-format";
import { FINANCIAL_COLUMNS, joinAddress, lineTaxSummary } from "../pdf/pdf-document";

export interface CreditNoteLineForPdf {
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

export interface CreditNoteForPdf {
  creditNoteNumber: string;
  issuedAt: Date;
  financialYear: string;
  currency: string;
  reason: string;
  originalInvoiceNumber: string;
  originalInvoiceDate: Date;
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
  items: CreditNoteLineForPdf[];
}

export function buildCreditNotePdfData(creditNote: CreditNoteForPdf): PdfDocumentData {
  const sellerLines = [
    creditNote.sellerLegalName,
    creditNote.sellerTradeName ? `Trade Name: ${creditNote.sellerTradeName}` : null,
    creditNote.sellerGstin ? `GSTIN: ${creditNote.sellerGstin}` : null,
    creditNote.sellerPan ? `PAN: ${creditNote.sellerPan}` : null,
    joinAddress(
      creditNote.sellerAddressLine1,
      creditNote.sellerAddressLine2,
      creditNote.sellerCity,
      joinAddress(creditNote.sellerState, creditNote.sellerPincode),
    ),
  ].filter((line): line is string => !!line && line.trim().length > 0);

  const buyerLines = [
    creditNote.buyerBusinessName ?? creditNote.buyerFullName,
    creditNote.buyerBusinessName && creditNote.buyerFullName ? `Attn: ${creditNote.buyerFullName}` : null,
    creditNote.buyerGstin ? `GSTIN: ${creditNote.buyerGstin}` : null,
    joinAddress(
      creditNote.buyerAddressLine1,
      creditNote.buyerAddressLine2,
      creditNote.buyerCity,
      joinAddress(creditNote.buyerState, creditNote.buyerPincode),
    ),
    creditNote.buyerEmail ? `Email: ${creditNote.buyerEmail}` : null,
    creditNote.buyerPhone ? `Phone: ${creditNote.buyerPhone}` : null,
  ].filter((line): line is string => !!line && line.trim().length > 0);

  const posLines = [
    creditNote.placeOfSupplyState ?? (creditNote.placeOfSupplyStateCode ? `State Code ${creditNote.placeOfSupplyStateCode}` : null),
    creditNote.placeOfSupplyState && creditNote.placeOfSupplyStateCode ? `State Code: ${creditNote.placeOfSupplyStateCode}` : null,
  ].filter((line): line is string => !!line && line.trim().length > 0);

  const rows: RowSpec[] = creditNote.items.map((line, index) => {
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
    title: "CREDIT NOTE",
    subtitle: `Reverses ${creditNote.originalInvoiceNumber} dated ${formatDate(creditNote.originalInvoiceDate)}`,
    documentNumberLabel: "Credit Note No",
    documentNumber: creditNote.creditNoteNumber,
    documentDateLabel: "Issue Date",
    documentDate: creditNote.issuedAt,
    meta: [
      { label: "Financial Year", value: creditNote.financialYear },
      { label: "Currency", value: creditNote.currency },
      { label: "Reason", value: creditNote.reason },
    ],
    seller: { title: "Seller", lines: sellerLines },
    buyer: { title: "Buyer", lines: buyerLines },
    pos: { title: "Place of Supply", lines: posLines },
    columns: FINANCIAL_COLUMNS,
    rows,
    totals: [
      { label: "Gross Amount", value: formatMoney(creditNote.grossAmount) },
      { label: "Taxable Amount", value: formatMoney(creditNote.taxableAmount) },
      { label: "CGST", value: formatMoney(creditNote.cgstAmount) },
      { label: "SGST", value: formatMoney(creditNote.sgstAmount) },
      { label: "IGST", value: formatMoney(creditNote.igstAmount) },
      { label: "Cess", value: formatMoney(creditNote.cessAmount) },
      { label: "Total Tax", value: formatMoney(creditNote.totalTax) },
    ],
    grandTotalLabel: "Total Credit",
    grandTotal: formatMoney(creditNote.totalAmount),
    footnote: "This credit note reverses the original invoice. It is system-generated and does not require a signature or stamp.",
    footerNote: `Seller: ${creditNote.sellerLegalName ?? ""} · GSTIN: ${creditNote.sellerGstin ?? "—"}`,
  };
}