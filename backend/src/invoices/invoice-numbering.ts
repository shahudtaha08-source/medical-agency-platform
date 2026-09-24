/**
 * Invoice numbering — financial-year logic + canonical format (Phase 5.7).
 *
 * FINANCIAL YEAR (Indian April 1 – March 31 convention):
 *   - A date on/after April 1 of year Y belongs to FY "Y-(Y+1)".
 *   - A date in January–March belongs to the PREVIOUS FY.
 *   Examples: 2026-03-31 → "2025-26"; 2026-04-01 → "2026-27";
 *             2026-12-25 → "2026-27"; 2027-02-10 → "2026-27".
 *
 * FORMAT: the canonical, platform-internal invoice number is
 *   INV/{FY}/{sequence}  where sequence is zero-padded to 6 digits
 *   (e.g. INV/2026-27/000001). This format is NOT legally mandated and is NOT
 *   derived from any government rule — it is a readable, strictly ordered,
 *   per-financial-year series. The actual sequence values come from the
 *   DB-backed invoice_number_counters table (never random, never timestamps,
 *   never client-supplied, never MAX+1).
 */
export function financialYearFor(date: Date): string {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth(); // 0 = January … 11 = December
  const startYear = month >= 3 ? year : year - 1; // Apr–Dec → current; Jan–Mar → previous
  const endShort = String(startYear + 1).slice(-2);
  return `${startYear}-${endShort}`;
}

export function formatInvoiceNumber(financialYear: string, sequence: number): string {
  return `INV/${financialYear}/${String(sequence).padStart(6, "0")}`;
}