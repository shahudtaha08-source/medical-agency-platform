import { financialYearFor } from "../invoices/invoice-numbering";

/**
 * Counter-sale numbering (Phase 6.2).
 *
 * Reuses the platform's existing, already-tested `financialYearFor` (Indian
 * 1 April - 31 March) rather than defining a second, subtly different year
 * boundary: a counter sale raised in March and an invoice raised in March must
 * land in the same financial year, or the books will not reconcile.
 *
 * FORMAT: CS/{FY}/{sequence:06d}, e.g. CS/2026-27/000001. A SEPARATE series
 * from SR/{FY} (receipts), INV/{FY} (invoices) and CN/{FY} (credit notes), and
 * backed by its own `offline_sale_sequences` table, so a counter sale can
 * never consume a number another series depends on.
 */
export { financialYearFor };

export function formatOfflineSaleNumber(financialYear: string, sequence: number): string {
  return `CS/${financialYear}/${String(sequence).padStart(6, "0")}`;
}

/** Prefix the stock ledger uses to recognise a counter sale's movements. */
export const OFFLINE_SALE_REFERENCE_PREFIX = "CS/";
