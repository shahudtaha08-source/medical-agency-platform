/**
 * Shared presentation building blocks for the phase-5.10 financial PDFs.
 *
 * PURE and pdfkit-independent: these helpers only turn FROZEN stored values
 * into the flattened DISPLAY strings the renderer draws (pdf-types.ts). They
 * perform no arithmetic, tax lookup, or DB access — an "EXEMPT" line with no
 * stored rate stays "EXEMPT", a missing GSTIN stays off the document.
 */
import { ColumnSpec } from "./pdf-types";
import { formatPercent } from "./pdf-format";

/**
 * The single line-item column layout used by BOTH the invoice and the credit
 * note (they are the same business document; the credit note just reverses
 * the stored invoice values). Sum of widths === 492pt — fits CONTENT_WIDTH.
 */
export const FINANCIAL_COLUMNS: ColumnSpec[] = [
  { header: "#", width: 14, align: "center" },
  { header: "Item", width: 130, align: "left" },
  { header: "HSN", width: 38, align: "center" },
  { header: "Qty", width: 22, align: "right" },
  { header: "Rate", width: 38, align: "right" },
  { header: "Taxable", width: 44, align: "right" },
  { header: "CGST", width: 38, align: "right" },
  { header: "SGST", width: 38, align: "right" },
  { header: "IGST", width: 38, align: "right" },
  { header: "Cess", width: 34, align: "right" },
  { header: "Total", width: 58, align: "right" },
];

/** Join only the present parts of an address into a single display line. */
export function joinAddress(...parts: Array<string | null | undefined>): string {
  const present = parts
    .map((part) => (part ?? "").trim())
    .filter((part) => part.length > 0);
  return present.join(", ");
}

/**
 * One-line tax summary for a frozen line item: uses ONLY the stored rate
 * values ("GST 18% · Cess 1%"). When no rates are stored (EXEMPT/NIL_RATED/
 * NON_TAXABLE) it falls back to the stored taxability status — it NEVER
 * invents a 0%/5%/18% rate for an untaxed line.
 */
export function lineTaxSummary(
  gstRate: number | string | null,
  cessRate: number | string | null,
  taxability: string,
): string {
  const parts: string[] = [];
  if (gstRate != null) parts.push(`GST ${formatPercent(gstRate)}%`);
  if (cessRate != null) parts.push(`Cess ${formatPercent(cessRate)}%`);
  if (parts.length === 0) return taxability;
  return parts.join(" · ");
}