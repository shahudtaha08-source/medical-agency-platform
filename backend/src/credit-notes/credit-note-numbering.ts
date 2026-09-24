/**
 * Credit-note numbering — financial-year logic + canonical format (Phase 5.9).
 *
 * The financial-year logic is shared with invoices (imported from the invoices
 * module): the Indian April 1 – March 31 convention. The FORMAT is a
 * SEPARATE, dedicated series so a credit note can never collide with an
 * invoice number:
 *
 *   CN/{FY}/{sequence}   where sequence is zero-padded to 6 digits
 *   (e.g. CN/2026-27/000001).
 *
 * The actual sequence values come from the DB-backed
 * credit_note_number_counters table (never random, never timestamps, never
 * client-supplied, never MAX+1) — a SEPARATE table from
 * invoice_number_counters.
 */
import { financialYearFor } from "../invoices/invoice-numbering";

export { financialYearFor };

export function formatCreditNoteNumber(financialYear: string, sequence: number): string {
  return `CN/${financialYear}/${String(sequence).padStart(6, "0")}`;
}