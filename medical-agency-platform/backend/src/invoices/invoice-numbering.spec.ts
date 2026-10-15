import { financialYearFor, formatInvoiceNumber } from "./invoice-numbering";

/**
 * Invoice numbering (Phase 5.7) — financial-year boundaries + canonical format.
 */
describe("Invoice numbering — financial year (April 1 – March 31)", () => {
  it("1. 31 March 2026 → FY 2025-26 (the day BEFORE the FY boundary)", () => {
    expect(financialYearFor(new Date("2026-03-31T23:59:59Z"))).toBe("2025-26");
  });

  it("2. 1 April 2026 → FY 2026-27 (the FIRST day of the new financial year)", () => {
    expect(financialYearFor(new Date("2026-04-01T00:00:00Z"))).toBe("2026-27");
  });

  it("3. mid-year and early-calendar-year dates belong to the same FY", () => {
    expect(financialYearFor(new Date("2026-09-22T12:00:00Z"))).toBe("2026-27");
    expect(financialYearFor(new Date("2027-02-10T00:00:00Z"))).toBe("2026-27");
  });

  it("4. canonical format INV/{FY}/{seq:06d} with zero-padding (never legally mandated)", () => {
    expect(formatInvoiceNumber("2026-27", 1)).toBe("INV/2026-27/000001");
    expect(formatInvoiceNumber("2026-27", 42)).toBe("INV/2026-27/000042");
    expect(formatInvoiceNumber("2026-27", 123456)).toBe("INV/2026-27/123456");
    expect(formatInvoiceNumber("2025-26", 999)).toBe("INV/2025-26/000999");
  });
});