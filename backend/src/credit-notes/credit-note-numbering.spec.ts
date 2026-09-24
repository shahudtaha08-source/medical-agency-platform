import { financialYearFor, formatCreditNoteNumber } from "./credit-note-numbering";

/**
 * Credit-note numbering (Phase 5.9) — SEPARATE CN/{FY} series.
 *
 * The financial-year logic is SHARED with invoices (same April 1 – March 31
 * convention); the FORMAT is a dedicated series so a credit note can never
 * collide with an invoice number.
 */
describe("Credit-note numbering — financial year (shared with invoices)", () => {
  it("uses the same April 1 – March 31 convention as invoice numbering", () => {
    expect(financialYearFor(new Date("2026-03-31T23:59:59Z"))).toBe("2025-26");
    expect(financialYearFor(new Date("2026-04-01T00:00:00Z"))).toBe("2026-27");
    expect(financialYearFor(new Date("2026-09-23T12:00:00Z"))).toBe("2026-27");
    expect(financialYearFor(new Date("2027-02-10T00:00:00Z"))).toBe("2026-27");
  });
});

describe("Credit-note numbering — canonical format CN/{FY}/{seq:06d}", () => {
  it("1. uses the CN prefix (never INV) with zero-padded 6-digit sequence", () => {
    expect(formatCreditNoteNumber("2026-27", 1)).toBe("CN/2026-27/000001");
    expect(formatCreditNoteNumber("2026-27", 42)).toBe("CN/2026-27/000042");
    expect(formatCreditNoteNumber("2026-27", 123456)).toBe("CN/2026-27/123456");
    expect(formatCreditNoteNumber("2025-26", 999)).toBe("CN/2025-26/000999");
  });

  it("2. can never collide with an invoice number of the same financial year", () => {
    expect(formatCreditNoteNumber("2026-27", 1)).not.toBe("INV/2026-27/000001");
    expect(formatCreditNoteNumber("2026-27", 1).startsWith("CN/")).toBe(true);
  });
});