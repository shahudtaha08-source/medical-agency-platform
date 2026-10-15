/**
 * Stock receipt numbering -- financial-year logic + canonical format (Phase 6).
 *
 * REUSES the platform's existing, already-tested `financialYearFor` (Indian
 * April 1 - March 31 convention) instead of defining a second, subtly different
 * year boundary: a receipt raised in March and an invoice raised in March must
 * belong to the same financial year, or the books will not reconcile.
 *
 * FORMAT: SR/{FY}/{sequence:06d}, e.g. SR/2026-27/000001. A SEPARATE series
 * from INV/{FY} and CN/{FY} and backed by its own
 * `stock_receipt_sequences` table, so a purchase receipt can never consume an
 * invoice or credit-note number. The sequence values come from an atomic
 * database upsert -- never random, never timestamps, never client-supplied,
 * never MAX+1.
 */
import { financialYearFor } from "../invoices/invoice-numbering";

export { financialYearFor };

export function formatReceiptNumber(financialYear: string, sequence: number): string {
  return `SR/${financialYear}/${String(sequence).padStart(6, "0")}`;
}

/**
 * Normalize an invoice number for duplicate detection.
 *
 * Bills print invoice identity inconsistently -- "INV-2026-0145", "inv 2026
 * 0145", "INV/2026/0145" are the same bill. Comparing raw strings would miss
 * every duplicate, so both sides are reduced to uppercase alphanumerics only.
 * This is a comparison key ONLY; the reviewed invoice number is stored and
 * displayed exactly as the supplier printed it.
 */
export function normalizeInvoiceNumber(invoiceNumber: string | null | undefined): string | null {
  const trimmed = invoiceNumber?.trim();
  if (!trimmed) return null;
  const squashed = trimmed.toUpperCase().replace(/[^A-Z0-9]+/g, "");
  return squashed.length > 0 ? squashed : null;
}

/**
 * The database-enforced duplicate key: "supplierId:normalizedInvoiceNumber".
 *
 * Returned only when BOTH parts are known. A NULL key means duplicate
 * detection is not yet possible (staff have not chosen the supplier, or the
 * invoice number could not be read yet) -- and NULL values are exempt from the
 * UNIQUE constraint, which is exactly the "warn, don't block" behaviour wanted
 * for a half-finished receipt.
 */
export function duplicateKeyFor(
  supplierId: number | null | undefined,
  invoiceNumber: string | null | undefined,
): string | null {
  if (supplierId == null) return null;
  const normalized = normalizeInvoiceNumber(invoiceNumber);
  if (!normalized) return null;
  return `${supplierId}:${normalized}`;
}
