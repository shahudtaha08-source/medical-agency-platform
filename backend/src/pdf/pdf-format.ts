/**
 * Deterministic display-formatting helpers for the generated financial PDFs
 * (Phase 5.10) — money/percent/rate/date and acronym-safe ASCII helpers.
 *
 * These are PURE and string-level: identical input -> identical output, in any
 * process, any locale, any timezone. They are used ONLY to turn the FROZEN
 * display values of immutable stored document rows into byte-stable strings.
 */

const MONTHS_ABBR = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const GROUP_MONEY_RE = new RegExp("(\\d)(?=(\\d{3})+(?!\\d))", "g");

/** 2 decimals + 3-digit grouping: 25592.5 -> "25,592.50". */
export function formatMoney(v: number | string): string {
  const neg = Number(v) < 0;
  const fixed = Math.abs(Number(v)).toFixed(2);
  const [int, frac] = fixed.split(".");
  return (neg ? "-" : "") + int.replace(GROUP_MONEY_RE, "$1,") + "." + frac;
}

/** Trim trailing zeros from a rate/percent display: 18.00 -> "18", 5.50 -> "5.5". */
export function formatPercent(v: number | string): string {
  const n = Number(v);
  return String(n % 1 === 0 ? n : parseFloat(n.toFixed(2)));
}

/** Frozen-ish day month year from UTC parts: "23 Sep 2026" (locale-independent). */
export function formatDate(v: Date | string): string {
  const d = v instanceof Date ? v : new Date(v);
  const day = String(d.getUTCDate()).padStart(2, "0");
  return day + " " + MONTHS_ABBR[d.getUTCMonth()] + " " + d.getUTCFullYear();
}

/** ASCII-safe fragment for PDF info Title / footer: strips non-printable + non-ASCII. */
export function safeAscii(v: string): string {
  return v.replace(/[^\x20-\x7E]/g, "?").trim();
}

/**
 * Safe fragment for the Content-Disposition filename (no path bytes, no spaces).
 * Document numbers carry "/" ("INV/2026-27/000001"); those are collapsed too so
 * the fragment is a single safe token.
 */
export function toFileFragment(v: string): string {
  return safeAscii(v).replace(/[+\s/]+/g, "-").replace(/-+/g, "-");
}

/**
 * Deterministic doc-info string for pdfkit (Title / footer note). ASCII-only;
 * strips everything outside printable WinAnsi so metadata can never carry
 * characters the built-in Helvetica stack cannot encode.
 */
export function docInfoAscii(v: string): string {
  return v.replace(/[^\x20-\x7E]/g, "").trim();
}