import { normalizeDate, parseBillText } from "../bill-text-parser";

/**
 * Parser tests (Phase 6, Phase 2). The parser is pure, so these run with no
 * database and no Nest testing module.
 *
 * The three strategies are each covered, plus the rules that protect the
 * workflow downstream: a value that cannot be read stays `null` (it is never
 * guessed into existence), and confidence is always reported.
 */
describe("normalizeDate", () => {
  it("reads an unambiguous ISO date", () => {
    expect(normalizeDate("2028-03-15")).toEqual({ iso: "2028-03-15", confidence: 0.95 });
  });

  it("reads day-first dates, the Indian convention", () => {
    expect(normalizeDate("28/09/2026")?.iso).toBe("2026-09-28");
    expect(normalizeDate("15-05-2028")?.iso).toBe("2028-05-15");
  });

  it("proves day-first by preferring it even when the first part exceeds 12", () => {
    // 13 cannot be a month, so this must be 13 May, not 13/"month 5".
    expect(normalizeDate("13/05/28")?.iso).toBe("2028-05-13");
  });

  it("reads a two-part value as month/year, not as a date", () => {
    // "09-28" carries no day, so it is a September 2028 expiry -> month end.
    expect(normalizeDate("09-28")?.iso).toBe("2028-09-30");
  });

  it("resolves a month/year expiry to the LAST day of that month", () => {
    const result = normalizeDate("05/28");
    expect(result?.iso).toBe("2028-05-31");
  });

  it("reads a named month expiry", () => {
    expect(normalizeDate("MAY-28")?.iso).toBe("2028-05-31");
    expect(normalizeDate("Dec 2027")?.iso).toBe("2027-12-31");
  });

  it("expands a two-digit year around the 70 pivot", () => {
    expect(normalizeDate("05/28")?.iso).toBe("2028-05-31");
    expect(normalizeDate("05/95")?.iso).toBe("1995-05-31");
  });

  it("marks an inferred month/year value with LOWER confidence than a read one", () => {
    const inferred = normalizeDate("05/28")!;
    const read = normalizeDate("31/05/2028")!;
    expect(inferred.confidence).toBeLessThan(read.confidence);
  });

  it("rejects an impossible date rather than inventing one", () => {
    expect(normalizeDate("31/02/2028")).toBeNull();
    expect(normalizeDate("13/13/2028")).toBeNull();
  });

  it("returns null for junk instead of guessing", () => {
    expect(normalizeDate("")).toBeNull();
    expect(normalizeDate("not a date")).toBeNull();
    expect(normalizeDate(undefined)).toBeNull();
  });
});

describe("parseBillText — labelled rows (strategy 1)", () => {
  it("reads key/value labels and keeps the raw line for the reviewer", () => {
    const extraction = parseBillText(
      [
        "TAX INVOICE",
        "Supplier: Sunrise Pharma Distributors",
        "Invoice No: INV-2026-0145",
        "Invoice Date: 12/08/2026",
        "GSTIN: 27AABCS1429B1ZX",
        "",
        "Dolo 650 | Qty: 100 | Free: 10 | Batch: A123 | Exp: 05/28 | MRP: 18.00 | Rate: 13.50 | Amount: 1350.00",
      ].join("\n"),
    );

    expect(extraction.header.invoiceNumber).toBe("INV-2026-0145");
    expect(extraction.header.supplierName).toBe("Sunrise Pharma Distributors");
    expect(extraction.header.supplierGstin).toBe("27AABCS1429B1ZX");
    expect(extraction.lines).toHaveLength(1);

    const line = extraction.lines[0];
    expect(line.productName).toBe("Dolo 650");
    expect(line.quantity).toBe(100);
    expect(line.freeQuantity).toBe(10);
    expect(line.batchNumber).toBe("A123");
    expect(line.expiryDate).toBe("2028-05-31");
    expect(line.mrp).toBe(18);
    expect(line.purchaseRate).toBe(13.5);
    expect(line.lineTotal).toBe(1350);
    expect(line.rawLine).toContain("Dolo 650");
  });
});

describe("parseBillText — column-mapped tables (strategy 2)", () => {
  it("applies a recognised header row to the rows beneath it", () => {
    const extraction = parseBillText(
      [
        "TAX INVOICE",
        "Invoice No: GP/7781",
        "Invoice Date: 01/09/2026",
        "",
        "S. No | Product Name | Batch No | Expiry | Qty | MRP | Purchase Rate | Amount",
        "1 | Becosules | BX7781 | 11/27 | 50 | 175.00 | 138.00 | 6900.00",
        "2 | Pan 40 | PN9910 | 03/28 | 25 | 96.50 | 78.00 | 1950.00",
      ].join("\n"),
    );

    expect(extraction.lines).toHaveLength(2);
    expect(extraction.lines[0]).toMatchObject({
      productName: "Becosules",
      batchNumber: "BX7781",
      expiryDate: "2027-11-30",
      quantity: 50,
      mrp: 175,
      purchaseRate: 138,
      lineTotal: 6900,
    });
    expect(extraction.lines[1]).toMatchObject({
      productName: "Pan 40",
      batchNumber: "PN9910",
      quantity: 25,
      purchaseRate: 78,
    });
  });

  it("does not treat the header row itself as a medicine line", () => {
    const extraction = parseBillText(
      [
        "S. No | Product Name | Batch No | Qty | Rate | Amount",
        "1 | Ascoril | AS01 | 10 | 95.00 | 950.00",
      ].join("\n"),
    );
    expect(extraction.lines).toHaveLength(1);
    expect(extraction.lines[0].productName).toBe("Ascoril");
  });
});

describe("parseBillText — positional fallback (strategy 3)", () => {
  it("maps a headerless row by cell count", () => {
    const extraction = parseBillText(
      ["1 | Montair-LC 10mg Tab 10's | A4401 | 12/27 | 40 | 320.00 | 255.00 | 10200.00"].join(
        "\n",
      ),
    );
    const line = extraction.lines[0];
    expect(line).toBeDefined();
    expect(line.productName).toContain("Montair-LC");
    expect(line.batchNumber).toBe("A4401");
    expect(line.quantity).toBe(40);
    // A date-shaped cell in the tail is read as the expiry, not discarded.
    expect(line.expiryDate).toBe("2027-12-31");
  });

  it("leaves unreadable values null instead of guessing", () => {
    const extraction = parseBillText(["1 | Azithral 500 | 10 | 12.50"].join("\n"));
    const line = extraction.lines[0];
    expect(line.quantity).toBe(10);
    expect(line.lineTotal).toBe(12.5);
    // Nothing on that line supported these -- they must stay unknown so the
    // review screen forces a human to fill them in.
    expect(line.mrp).toBeNull();
    expect(line.expiryDate).toBeNull();
    expect(line.batchNumber).toBeNull();
  });

  it("gives every line the same set of keys, with null for what it could not read", () => {
    const line = parseBillText(["1 | Azithral 500 | 10 | 12.50"].join("\n")).lines[0];
    for (const field of [
      "productName",
      "quantity",
      "freeQuantity",
      "batchNumber",
      "mfgDate",
      "expiryDate",
      "mrp",
      "purchaseRate",
      "sellingPrice",
      "discountPercent",
      "taxRate",
      "taxAmount",
      "lineTotal",
    ]) {
      expect(line).toHaveProperty(field);
      expect(Object.keys(line)).toContain(field);
    }
  });
});

describe("parseBillText — money", () => {
  it("reads Indian digit grouping and decimals", () => {
    const extraction = parseBillText(
      [
        "1 | Calpol 500 | CP1 | 10/27 | 20 | 32.00 | 26.00 | 520.00",
        "",
        "Sub Total                                              1,24,000.50",
        "Total GST                                                2,480.01",
        "Grand Total                                           1,26,480.51",
      ].join("\n"),
    );
    expect(extraction.subtotal).toBe(124000.5);
    expect(extraction.taxTotal).toBe(2480.01);
    expect(extraction.grandTotal).toBe(126480.51);
  });

  it("never lets a 'Page Total' become the invoice total", () => {
    const extraction = parseBillText(
      [
        "1 | Calpol 500 | CP1 | 10/27 | 20 | 32.00 | 26.00 | 520.00",
        "Page Total                                              520.00",
        "Grand Total                                           5,200.00",
      ].join("\n"),
    );
    expect(extraction.grandTotal).toBe(5200);
  });
});

describe("parseBillText — safety", () => {
  it("ignores page furniture and totals as medicine lines", () => {
    const extraction = parseBillText(
      [
        "TAX INVOICE",
        "Invoice No: T-1",
        "Page 1 of 2",
        "Thank You",
        "Grand Total 100.00",
      ].join("\n"),
    );
    expect(extraction.lines).toHaveLength(0);
  });

  it("always reports the verbatim text it worked from", () => {
    const text = "TAX INVOICE\nInvoice No: T-1";
    expect(parseBillText(text).rawText).toBe(text);
  });

  it("reports a confidence figure whenever it read a line", () => {
    const extraction = parseBillText(
      ["1 | Calpol 500 | CP1 | 10/27 | 20 | 32.00 | 26.00 | 520.00"].join("\n"),
    );
    expect(extraction.confidence).not.toBeNull();
    expect(extraction.confidence!).toBeGreaterThan(0);
    expect(extraction.confidence!).toBeLessThanOrEqual(1);
  });

  it("returns null confidence rather than a perfect score for an empty bill", () => {
    const extraction = parseBillText("");
    expect(extraction.lines).toHaveLength(0);
    expect(extraction.confidence).toBeNull();
  });

  it("handles an empty or junk document without throwing", () => {
    expect(() => parseBillText("")).not.toThrow();
    expect(parseBillText("").lines).toEqual([]);
    expect(parseBillText(undefined as unknown as string).lines).toEqual([]);
  });
});
