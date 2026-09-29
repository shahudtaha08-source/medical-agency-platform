import {
  duplicateKeyFor,
  financialYearFor,
  formatReceiptNumber,
  normalizeInvoiceNumber,
} from "../receipt-numbering";

/**
 * Stock receipt numbering -- pure financial-year logic and canonical format.
 *
 * REUSES the platform's existing, already-tested `financialYearFor` (Indian
 * April 1 - March 31 convention) instead of defining a second, subtly different
 * year boundary: a receipt raised in March and an invoice raised in March must
 * belong to the same financial year, or the books will not reconcile.
 *
 * FORMAT: SR/{FY}/{sequence:06d}, e.g. SR/2026-27/000001. A SEPARATE series
 * from INV/{FY} and CN/{FY} and backed by its own `stock_receipt_sequences`
 * table, so a purchase receipt can never consume an invoice or credit-note
 * number. The sequence values come from an atomic database upsert -- never
 * random, never timestamps, never client-supplied, never MAX+1 -- so two
 * concurrent uploads can never be handed the same receipt number.
 */

describe("formatReceiptNumber", () => {
  it("zero-pads the sequence to six digits under an SR/<FY>/ prefix", () => {
    expect(formatReceiptNumber("2026-27", 1)).toBe("SR/2026-27/000001");
    expect(formatReceiptNumber("2026-27", 42)).toBe("SR/2026-27/000042");
    expect(formatReceiptNumber("2026-27", 999999)).toBe("SR/2026-27/999999");
  });

  it("does not truncate a sequence that overflows six digits", () => {
    // A million receipts in one financial year is unrealistic, but silently
    // losing the leading digit would produce a number that collides with an
    // earlier receipt, so the value is printed in full.
    expect(formatReceiptNumber("2026-27", 1000000)).toBe("SR/2026-27/1000000");
  });

  it("keeps a leading-zero financial year label intact", () => {
    expect(formatReceiptNumber("2025-26", 7)).toBe("SR/2025-26/000007");
  });
});

describe("financialYearFor", () => {
  // The receipt series and the invoice series must agree on the year boundary,
  // otherwise a March receipt and a March invoice land in different books.
  it("uses the Indian April 1 - March 31 convention", () => {
    expect(financialYearFor(new Date("2026-04-01T00:00:00.000Z"))).toBe("2026-27");
    expect(financialYearFor(new Date("2026-12-31T23:59:59.000Z"))).toBe("2026-27");
    expect(financialYearFor(new Date("2027-03-31T00:00:00.000Z"))).toBe("2026-27");
  });

  it("starts the new financial year exactly on April 1", () => {
    expect(financialYearFor(new Date("2026-03-31T23:59:59.000Z"))).toBe("2025-26");
    expect(financialYearFor(new Date("2026-04-01T00:00:00.000Z"))).toBe("2026-27");
  });

  it("crosses the year boundary correctly in both directions", () => {
    expect(financialYearFor(new Date("2024-01-15T00:00:00.000Z"))).toBe("2023-24");
    expect(financialYearFor(new Date("2028-06-30T00:00:00.000Z"))).toBe("2028-29");
  });
});

describe("normalizeInvoiceNumber", () => {
  it("collapses cosmetic differences that denote the same bill", () => {
    // These are all the same invoice; comparing raw strings would miss all of
    // them and let the same bill be entered twice.
    expect(normalizeInvoiceNumber("INV-2026-0145")).toBe("INV20260145");
    expect(normalizeInvoiceNumber("inv 2026 0145")).toBe("INV20260145");
    expect(normalizeInvoiceNumber("INV/2026/0145")).toBe("INV20260145");
    expect(normalizeInvoiceNumber("  Inv-2026-0145  ")).toBe("INV20260145");
  });

  it("strips every non-alphanumeric character", () => {
    expect(normalizeInvoiceNumber("INV#2026#0145(A)")).toBe("INV20260145A");
    expect(normalizeInvoiceNumber("a.b_c-d")).toBe("ABCD");
  });

  it("returns null for empty, whitespace-only or punctuation-only input", () => {
    // Null is meaningful: it disables duplicate detection rather than
    // collapsing distinct bills onto one shared key.
    expect(normalizeInvoiceNumber(null)).toBeNull();
    expect(normalizeInvoiceNumber(undefined)).toBeNull();
    expect(normalizeInvoiceNumber("")).toBeNull();
    expect(normalizeInvoiceNumber("   ")).toBeNull();
    expect(normalizeInvoiceNumber("---")).toBeNull();
  });

  it("preserves genuinely different invoice numbers as different", () => {
    expect(normalizeInvoiceNumber("INV-2026-0145")).not.toBe(
      normalizeInvoiceNumber("INV-2026-0146"),
    );
    expect(normalizeInvoiceNumber("A-1")).not.toBe(normalizeInvoiceNumber("A-2"));
  });
});

describe("duplicateKeyFor", () => {
  it("combines the supplier and the normalized invoice number", () => {
    expect(duplicateKeyFor(7, "INV-2026-0145")).toBe("7:INV20260145");
  });

  it("treats cosmetically different printings of one bill as the same key", () => {
    expect(duplicateKeyFor(7, "inv-2026-0145")).toBe(duplicateKeyFor(7, "INV/2026/0145"));
  });

  it("scopes the key by supplier so two suppliers may share an invoice number", () => {
    // Invoice numbers are only unique within a supplier, never globally.
    expect(duplicateKeyFor(7, "INV-1")).not.toBe(duplicateKeyFor(8, "INV-1"));
  });

  it("returns null when the supplier is unknown, disabling duplicate detection", () => {
    expect(duplicateKeyFor(null, "INV-2026-0145")).toBeNull();
    expect(duplicateKeyFor(undefined, "INV-2026-0145")).toBeNull();
  });

  it("returns null when the invoice number is unknown or unreadable", () => {
    expect(duplicateKeyFor(7, null)).toBeNull();
    expect(duplicateKeyFor(7, "   ")).toBeNull();
    expect(duplicateKeyFor(7, "###")).toBeNull();
  });

  it("returns null only when BOTH halves are missing-or-blank", () => {
    expect(duplicateKeyFor(null, null)).toBeNull();
    expect(duplicateKeyFor(7, "A")).not.toBeNull();
    expect(duplicateKeyFor(null, "A")).toBeNull();
  });
});
