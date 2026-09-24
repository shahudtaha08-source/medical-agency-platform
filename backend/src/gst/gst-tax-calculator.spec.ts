import Decimal from "decimal.js";
import {
  calculateGstDocument,
  calculateGstLine,
  validateGstLineInput,
} from "./gst-tax-calculator";
import {
  GstValidationError,
  TAX_MODE_VALUES,
  ZERO_TAX_CLASSIFICATIONS,
  type GstErrorCode,
} from "./gst-tax-types";

/** Runs a function, returning the thrown GstErrorCode (or null when no throw). */
function catchCode(fn: () => unknown): GstErrorCode | null {
  try {
    fn();
    return null;
  } catch (err) {
    if (err instanceof GstValidationError) return err.code;
    throw err;
  }
}

const TAXABLE_LINE = {
  taxability: "TAXABLE",
  taxMode: "EXCLUSIVE",
  sellerStateCode: "29",
  placeOfSupplyStateCode: "29",
} as const;

describe("calculateGstLine — exclusive mode", () => {
  test("1. exclusive taxable intra-state", () => {
    const r = calculateGstLine({ ...TAXABLE_LINE, price: "100", quantity: 1, gstRate: "5" });
    expect(r.grossAmount.toFixed(2)).toBe("100.00");
    expect(r.taxableAmount.toFixed(2)).toBe("100.00");
    expect(r.gst.toFixed(2)).toBe("5.00");
    expect(r.cgst.toFixed(2)).toBe("2.50");
    expect(r.sgst.toFixed(2)).toBe("2.50");
    expect(r.igst.toFixed(2)).toBe("0.00");
    expect(r.cess.toFixed(2)).toBe("0.00");
    expect(r.lineTotal.toFixed(2)).toBe("105.00");
  });

  test("2. exclusive taxable inter-state (POS differs → IGST only)", () => {
    const r = calculateGstLine({
      ...TAXABLE_LINE,
      price: "100",
      quantity: 1,
      gstRate: "5",
      placeOfSupplyStateCode: "27",
    });
    expect(r.gst.toFixed(2)).toBe("5.00");
    expect(r.igst.toFixed(2)).toBe("5.00");
    expect(r.cgst.toFixed(2)).toBe("0.00");
    expect(r.sgst.toFixed(2)).toBe("0.00");
    expect(r.lineTotal.toFixed(2)).toBe("105.00");
  });

  test("5. quantity > 1", () => {
    const r = calculateGstLine({ ...TAXABLE_LINE, price: "100", quantity: 3, gstRate: "5" });
    expect(r.taxableAmount.toFixed(2)).toBe("300.00");
    expect(r.gst.toFixed(2)).toBe("15.00");
    expect(r.cgst.toFixed(2)).toBe("7.50");
    expect(r.sgst.toFixed(2)).toBe("7.50");
    expect(r.lineTotal.toFixed(2)).toBe("315.00");
  });

  test("6. GST rate with decimal precision (12.5% and 0.25%)", () => {
    const r1 = calculateGstLine({ ...TAXABLE_LINE, price: "100", quantity: 1, gstRate: "12.5" });
    expect(r1.gst.toFixed(2)).toBe("12.50");
    expect(r1.lineTotal.toFixed(2)).toBe("112.50");
    const r2 = calculateGstLine({ ...TAXABLE_LINE, price: "200", quantity: 1, gstRate: "0.25" });
    expect(r2.gst.toFixed(2)).toBe("0.50");
    expect(r2.cgst.toFixed(2)).toBe("0.25");
    expect(r2.sgst.toFixed(2)).toBe("0.25");
    expect(r2.lineTotal.toFixed(2)).toBe("200.50");
  });

  test("7. zero-rate TAXABLE classification (explicit 0 is allowed and produces no tax)", () => {
    const r = calculateGstLine({ ...TAXABLE_LINE, price: "100", quantity: 1, gstRate: "0" });
    expect(r.gst.toFixed(2)).toBe("0.00");
    expect(r.cgst.toFixed(2)).toBe("0.00");
    expect(r.sgst.toFixed(2)).toBe("0.00");
    expect(r.igst.toFixed(2)).toBe("0.00");
    expect(r.lineTotal.toFixed(2)).toBe("100.00");
    expect(r.gstRate?.toString()).toBe("0");
  });

  test("exclusive invariants: gross == taxable and total == taxable + taxes", () => {
    for (const price of ["0.01", "0.1", "12.49", "100", "9999.99"]) {
      for (const rate of ["0", "0.25", "5", "12.5", "18", "28"]) {
        const r = calculateGstLine({ ...TAXABLE_LINE, price, quantity: 3, gstRate: rate });
        expect(r.grossAmount.eq(r.taxableAmount)).toBe(true);
        expect(
          r.lineTotal.eq(r.taxableAmount.plus(r.cgst).plus(r.sgst).plus(r.igst).plus(r.cess)),
        ).toBe(true);
        expect(r.gst.eq(r.cgst.plus(r.sgst).plus(r.igst))).toBe(true);
      }
    }
  });
});

describe("calculateGstLine — inclusive mode", () => {
  test("3. inclusive taxable intra-state (price already includes GST)", () => {
    const r = calculateGstLine({
      taxability: "TAXABLE",
      taxMode: "INCLUSIVE",
      sellerStateCode: "29",
      placeOfSupplyStateCode: "29",
      price: "105",
      quantity: 1,
      gstRate: "5",
    });
    expect(r.grossAmount.toFixed(2)).toBe("105.00");
    expect(r.taxableAmount.toFixed(2)).toBe("100.00");
    expect(r.gst.toFixed(2)).toBe("5.00");
    expect(r.cgst.toFixed(2)).toBe("2.50");
    expect(r.sgst.toFixed(2)).toBe("2.50");
    expect(r.igst.toFixed(2)).toBe("0.00");
    expect(r.lineTotal.toFixed(2)).toBe("105.00");
  });

  test("4. inclusive taxable inter-state (POS differs → IGST only)", () => {
    const r = calculateGstLine({
      taxability: "TAXABLE",
      taxMode: "INCLUSIVE",
      sellerStateCode: "29",
      placeOfSupplyStateCode: "27",
      price: "118",
      quantity: 1,
      gstRate: "18",
    });
    expect(r.grossAmount.toFixed(2)).toBe("118.00");
    expect(r.taxableAmount.toFixed(2)).toBe("100.00");
    expect(r.gst.toFixed(2)).toBe("18.00");
    expect(r.igst.toFixed(2)).toBe("18.00");
    expect(r.cgst.toFixed(2)).toBe("0.00");
    expect(r.sgst.toFixed(2)).toBe("0.00");
    expect(r.lineTotal.toFixed(2)).toBe("118.00");
  });

  test("inclusive invariants: taxable + gst === rounded gross total", () => {
    const lines: Array<{ price: string; gstRate: string; pos: string }> = [
      { price: "106", gstRate: "6", pos: "29" },
      { price: "118", gstRate: "18", pos: "27" },
      { price: "123.75", gstRate: "12.5", pos: "29" },
      { price: "0.60", gstRate: "5", pos: "29" },
      { price: "6.59", gstRate: "0.25", pos: "29" },
    ];
    for (const { price, gstRate, pos } of lines) {
      const r = calculateGstLine({
        taxability: "TAXABLE",
        taxMode: "INCLUSIVE",
        sellerStateCode: "29",
        placeOfSupplyStateCode: pos,
        price,
        quantity: 1,
        gstRate,
      });
      expect(r.taxableAmount.plus(r.gst).eq(r.grossAmount)).toBe(true);
      expect(r.lineTotal.eq(r.taxableAmount.plus(r.cgst).plus(r.sgst).plus(r.igst).plus(r.cess))).toBe(true);
      expect(r.gst.eq(r.cgst.plus(r.sgst).plus(r.igst))).toBe(true);
    }
  });
});

describe("calculateGstLine — state determination", () => {
  test("19. same-state comparison is intra-state", () => {
    const r = calculateGstLine({ ...TAXABLE_LINE, price: "250", quantity: 2, gstRate: "12" });
    expect(r.sellerStateCode).toBe("29");
    expect(r.placeOfSupplyStateCode).toBe("29");
    expect(r.cgst.plus(r.sgst).eq(r.gst)).toBe(true);
    expect(r.igst.isZero()).toBe(true);
    expect(r.gst.toFixed(2)).toBe("60.00");
  });

  test("20. different-state comparison is inter-state", () => {
    const r = calculateGstLine({
      ...TAXABLE_LINE,
      price: "250",
      quantity: 2,
      gstRate: "12",
      placeOfSupplyStateCode: "07",
    });
    expect(r.cgst.isZero()).toBe(true);
    expect(r.sgst.isZero()).toBe(true);
    expect(r.igst.eq(r.gst)).toBe(true);
    expect(r.gst.toFixed(2)).toBe("60.00");
  });

  test("state codes are normalized (whitespace trimmed)", () => {
    const r = calculateGstLine({
      ...TAXABLE_LINE,
      sellerStateCode: " 29 ",
      placeOfSupplyStateCode: " 29 ",
      price: "10",
      quantity: 1,
      gstRate: "5",
    });
    expect(r.sellerStateCode).toBe("29");
    expect(r.placeOfSupplyStateCode).toBe("29");
  });

  test("21. CGST/SGST never coexist with IGST (swept across many inputs)", () => {
    const rates = ["0", "0.25", "5", "12.5", "18", "28", "99.99"];
    const pos = ["01", "07", "29", "99"];
    for (const rate of rates) {
      for (const p of pos) {
        for (const mode of TAX_MODE_VALUES) {
          const r = calculateGstLine({ ...TAXABLE_LINE, taxMode: mode, price: "33.33", quantity: 4, gstRate: rate, placeOfSupplyStateCode: p });
          const hasCgstOrSgst = !r.cgst.isZero() || !r.sgst.isZero();
          const hasIgst = !r.igst.isZero();
          expect(hasCgstOrSgst && hasIgst).toBe(false);
          expect([r.cgst, r.sgst, r.igst, r.gst, r.taxableAmount, r.lineTotal, r.cess].every((v) => !v.isNegative())).toBe(true);
        }
      }
    }
  });
});

describe("calculateGstLine — zero-tax classifications", () => {
  for (const taxability of ZERO_TAX_CLASSIFICATIONS) {
    test(`${taxability}: all tax components are zero even when a rate is supplied`, () => {
      const r = calculateGstLine({
        taxability,
        taxMode: "EXCLUSIVE",
        price: "100",
        quantity: 2,
        gstRate: "5",
        cessRate: "10",
      });
      expect(r.gstRate).toBeNull();
      expect(r.cessRate).toBeNull();
      expect(r.gst.toFixed(2)).toBe("0.00");
      expect(r.cgst.toFixed(2)).toBe("0.00");
      expect(r.sgst.toFixed(2)).toBe("0.00");
      expect(r.igst.toFixed(2)).toBe("0.00");
      expect(r.cess.toFixed(2)).toBe("0.00");
      expect(r.taxableAmount.toFixed(2)).toBe("200.00");
      expect(r.lineTotal.toFixed(2)).toBe("200.00");
      expect(r.sellerStateCode).toBeNull();
      expect(r.placeOfSupplyStateCode).toBeNull();
    });
  }

  test("zero-tax lines do NOT require state codes or GST rate (no tax to determine)", () => {
    for (const taxability of ZERO_TAX_CLASSIFICATIONS) {
      const r = calculateGstLine({ taxability, taxMode: "EXCLUSIVE", price: "10", quantity: 1 });
      expect(r.gst.isZero()).toBe(true);
      expect(r.lineTotal.toFixed(2)).toBe("10.00");
    }
  });

  test("non-taxable lines ignore a supplied cess rate (classification wins)", () => {
    const r = calculateGstLine({
      taxability: "NON_TAXABLE",
      taxMode: "INCLUSIVE",
      price: "100",
      quantity: 1,
      cessRate: "1",
    });
    expect(r.cess.toFixed(2)).toBe("0.00");
    expect(r.lineTotal.toFixed(2)).toBe("100.00");
  });
});

describe("calculateGstLine — validation errors (controlled domain errors)", () => {
  test("11. missing GST rate for a TAXABLE line => MISSING_GST_RATE", () => {
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, price: "100", quantity: 1, gstRate: null as never }))).toBe("MISSING_GST_RATE");
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, price: "100", quantity: 1, gstRate: "" as never }))).toBe("MISSING_GST_RATE");
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, price: "100", quantity: 1 }))).toBe("MISSING_GST_RATE");
  });

  test("12. missing seller state => MISSING_SELLER_STATE", () => {
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, sellerStateCode: undefined, price: "100", quantity: 1, gstRate: "5" }))).toBe("MISSING_SELLER_STATE");
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, sellerStateCode: "", price: "100", quantity: 1, gstRate: "5" }))).toBe("MISSING_SELLER_STATE");
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, sellerStateCode: "PENDING", price: "100", quantity: 1, gstRate: "5" }))).toBe("MISSING_SELLER_STATE");
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, sellerStateCode: "pending", price: "100", quantity: 1, gstRate: "5" }))).toBe("MISSING_SELLER_STATE");
  });

  test("13. missing POS state => MISSING_PLACE_OF_SUPPLY", () => {
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, placeOfSupplyStateCode: undefined, price: "100", quantity: 1, gstRate: "5" }))).toBe("MISSING_PLACE_OF_SUPPLY");
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, placeOfSupplyStateCode: "", price: "100", quantity: 1, gstRate: "5" }))).toBe("MISSING_PLACE_OF_SUPPLY");
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, placeOfSupplyStateCode: "PENDING", price: "100", quantity: 1, gstRate: "5" }))).toBe("MISSING_PLACE_OF_SUPPLY");
  });

  test("14. PENDING taxability => PENDING_TAXABILITY (never a default rate)", () => {
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, taxability: "PENDING", price: "100", quantity: 1, gstRate: "5" }))).toBe("PENDING_TAXABILITY");
  });

  test("15. negative price => INVALID_PRICE", () => {
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, price: "-1", quantity: 1, gstRate: "5" }))).toBe("INVALID_PRICE");
  });

  test("16. negative quantity => INVALID_QUANTITY", () => {
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, price: "1", quantity: -2, gstRate: "5" }))).toBe("INVALID_QUANTITY");
  });

  test("17. negative GST rate => INVALID_GST_RATE", () => {
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, price: "100", quantity: 1, gstRate: "-5" }))).toBe("INVALID_GST_RATE");
  });

  test("18. invalid tax mode => INVALID_TAX_MODE", () => {
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, taxMode: "TOTAL" as never, price: "100", quantity: 1, gstRate: "5" }))).toBe("INVALID_TAX_MODE");
  });

  test("invalid taxability value => INVALID_TAXABILITY", () => {
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, taxability: "MAYBE" as never, price: "100", quantity: 1, gstRate: "5" }))).toBe("INVALID_TAXABILITY");
  });

  test("non-finite price/quantity/rate => controlled errors (no NaN propagation)", () => {
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, price: NaN as never, quantity: "1", gstRate: "5" }))).toBe("INVALID_PRICE");
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, price: "100", quantity: Infinity as never, gstRate: "5" }))).toBe("INVALID_QUANTITY");
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, price: "100", quantity: "1", gstRate: NaN as never }))).toBe("INVALID_GST_RATE");
  });

  test("error is an instance of GstValidationError with a machine-readable code", () => {
    let caught: unknown;
    try {
      calculateGstLine({ ...TAXABLE_LINE, price: "-5", quantity: 1, gstRate: "5" });
      caught = new Error("should have thrown");
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(GstValidationError);
    expect((caught as GstValidationError).code).toBe("INVALID_PRICE");
    expect((caught as GstValidationError).message).toContain("negative");
  });

  test("validateGstLineInput and calculateGstLine throw identically", () => {
    expect(catchCode(() => validateGstLineInput({ ...TAXABLE_LINE, price: "100", quantity: 1 }))).toBe("MISSING_GST_RATE");
    expect(catchCode(() => validateGstLineInput({ ...TAXABLE_LINE, price: "100", quantity: 1, gstRate: "5" }))).toBeNull();
  });
});

describe("calculateGstLine — rounding & decimal strategy", () => {
  test("22. decimal precision / floating-point regression: arithmetic is exact (0.1 + 0.2 !== float garbage)", () => {
    expect(new Decimal("0.1").plus(new Decimal("0.2")).toString()).toBe("0.3");
    const r = calculateGstLine({ ...TAXABLE_LINE, price: "0.1", quantity: 1, gstRate: "18" });
    expect(r.gst.toFixed(2)).toBe("0.02");
    expect(r.lineTotal.toFixed(2)).toBe("0.12");
  });

  test("23. explicit rounding: ROUND_HALF_UP on each component", () => {
    // 0.005 → 0.01 (half up, not floor)
    const halfUp = calculateGstLine({ ...TAXABLE_LINE, price: "0.01", quantity: 1, gstRate: "50" });
    expect(halfUp.gst.toFixed(2)).toBe("0.01");
    // 0.004 → 0.00
    const belowHalf = calculateGstLine({ ...TAXABLE_LINE, price: "0.01", quantity: 1, gstRate: "40" });
    expect(belowHalf.gst.toFixed(2)).toBe("0.00");
    // Odd-paisa GST split: 1.25 x 50% = 0.625 -> 0.63; cgst = 0.63/2 = 0.315 -> 0.32;
    // sgst absorbs the remainder: 0.63 - 0.32 = 0.31 (cgst + sgst === gst exactly)
    const oddSplit = calculateGstLine({ ...TAXABLE_LINE, price: "1.25", quantity: 1, gstRate: "50" });
    expect(oddSplit.gst.toFixed(2)).toBe("0.63");
    expect(oddSplit.cgst.toFixed(2)).toBe("0.32");
    expect(oddSplit.sgst.toFixed(2)).toBe("0.31");
    expect(oddSplit.cgst.plus(oddSplit.sgst).eq(oddSplit.gst)).toBe(true);
    expect(oddSplit.lineTotal.toFixed(2)).toBe("1.88");
  });

  test("rates are returned unrounded (consumed exactly)", () => {
    const r = calculateGstLine({ ...TAXABLE_LINE, price: "10", quantity: 1, gstRate: "12.5", cessRate: "0.25" });
    expect(r.gstRate?.toString()).toBe("12.5");
    expect(r.cessRate?.toString()).toBe("0.25");
  });

  test("26. very small monetary values stay deterministic", () => {
    const r1 = calculateGstLine({ ...TAXABLE_LINE, price: "0.01", quantity: 1, gstRate: "5" });
    expect(r1.taxableAmount.toFixed(2)).toBe("0.01");
    expect(r1.gst.toFixed(2)).toBe("0.00");
    expect(r1.lineTotal.toFixed(2)).toBe("0.01");
    const r2 = calculateGstLine({ ...TAXABLE_LINE, price: "0.01", quantity: 1, gstRate: "0.1" });
    expect(r2.gst.toFixed(2)).toBe("0.00");
    expect(r2.lineTotal.toFixed(2)).toBe("0.01");
  });

  test("27. large monetary values stay exact (no safe-integer surprises)", () => {
    const r = calculateGstLine({ ...TAXABLE_LINE, price: "12345678.90", quantity: 500, gstRate: "18" });
    expect(r.taxableAmount.toString()).toBe("6172839450");
    expect(r.gst.toString()).toBe("1111111101");
    expect(r.cgst.toString()).toBe("555555550.5");
    expect(r.sgst.toString()).toBe("555555550.5");
    expect(r.lineTotal.toString()).toBe("7283950551");
  });

  test("zero price / zero quantity produce zero lines (allowed, deterministic)", () => {
    const r0 = calculateGstLine({ ...TAXABLE_LINE, price: "0", quantity: 5, gstRate: "18" });
    expect(r0.lineTotal.toFixed(2)).toBe("0.00");
    const r1 = calculateGstLine({ ...TAXABLE_LINE, price: "100", quantity: 0, gstRate: "18" });
    expect(r1.lineTotal.toFixed(2)).toBe("0.00");
  });

  test("numeric number inputs resolve to the same exact result as string inputs", () => {
    const fromString = calculateGstLine({ ...TAXABLE_LINE, price: "0.1", quantity: "0.3", gstRate: "18" });
    const fromNumber = calculateGstLine({ ...TAXABLE_LINE, price: 0.1, quantity: 0.3, gstRate: 18 });
    expect(fromNumber.taxableAmount.eq(fromString.taxableAmount)).toBe(true);
    expect(fromNumber.gst.eq(fromString.gst)).toBe(true);
  });

  test("determinism: same input, identical output (deep equality of values)", () => {
    const a = calculateGstLine({ ...TAXABLE_LINE, price: "33.33", quantity: 7, gstRate: "12.5", cessRate: "0.5" });
    const b = calculateGstLine({ ...TAXABLE_LINE, price: "33.33", quantity: 7, gstRate: "12.5", cessRate: "0.5" });
    for (const field of ["grossAmount", "taxableAmount", "gst", "cgst", "sgst", "igst", "cess", "lineTotal"] as const) {
      expect(a[field].toString()).toBe(b[field].toString());
    }
  });
});

describe("calculateGstLine — cess (optional, explicit, no default)", () => {
  test("28. cess computed only when cessRate is supplied on a TAXABLE line", () => {
    const withCess = calculateGstLine({ ...TAXABLE_LINE, price: "1000", quantity: 1, gstRate: "18", cessRate: "1" });
    expect(withCess.taxableAmount.toFixed(2)).toBe("1000.00");
    expect(withCess.gst.toFixed(2)).toBe("180.00");
    expect(withCess.cess.toFixed(2)).toBe("10.00");
    expect(withCess.cgst.toFixed(2)).toBe("90.00");
    expect(withCess.sgst.toFixed(2)).toBe("90.00");
    expect(withCess.lineTotal.toFixed(2)).toBe("1190.00");

    const withoutCess = calculateGstLine({ ...TAXABLE_LINE, price: "1000", quantity: 1, gstRate: "18" });
    expect(withoutCess.cess.toFixed(2)).toBe("0.00");

    const explicitDefault = calculateGstLine({ ...TAXABLE_LINE, price: "1000", quantity: 1, gstRate: "18", cessRate: "0" });
    expect(explicitDefault.cess.toFixed(2)).toBe("0.00");
  });

  test("cess applies in inter-state too (on the taxable base, not split)", () => {
    const r = calculateGstLine({ ...TAXABLE_LINE, placeOfSupplyStateCode: "27", price: "1000", quantity: 1, gstRate: "18", cessRate: "1" });
    expect(r.igst.toFixed(2)).toBe("180.00");
    expect(r.cgst.toFixed(2)).toBe("0.00");
    expect(r.cess.toFixed(2)).toBe("10.00");
    expect(r.lineTotal.toFixed(2)).toBe("1190.00");
  });

  test("cess uses ROUND_HALF_UP on the computed amount", () => {
    const r = calculateGstLine({ ...TAXABLE_LINE, price: "0.01", quantity: 1, gstRate: "0", cessRate: "50" });
    expect(r.cess.toFixed(2)).toBe("0.01");
  });

  test("negative cess rate => INVALID_CESS_RATE", () => {
    expect(catchCode(() => calculateGstLine({ ...TAXABLE_LINE, price: "100", quantity: 1, gstRate: "5", cessRate: "-1" }))).toBe("INVALID_CESS_RATE");
  });
});

describe("calculateGstDocument — aggregation invariants", () => {
  test("24. document totals equal the sum of line results", () => {
    const doc = calculateGstDocument([
      { taxability: "TAXABLE", taxMode: "EXCLUSIVE", sellerStateCode: "29", placeOfSupplyStateCode: "29", price: "100", quantity: 2, gstRate: "18" },
      { taxability: "TAXABLE", taxMode: "INCLUSIVE", sellerStateCode: "29", placeOfSupplyStateCode: "27", price: "118", quantity: 1, gstRate: "18" },
      { taxability: "NIL_RATED", taxMode: "EXCLUSIVE", price: "50", quantity: 2 },
    ]);
    expect(doc.lines).toHaveLength(3);
    expect(doc.taxableAmount.toFixed(2)).toBe("400.00");
    expect(doc.cgst.toFixed(2)).toBe("18.00");
    expect(doc.sgst.toFixed(2)).toBe("18.00");
    expect(doc.igst.toFixed(2)).toBe("18.00");
    expect(doc.gst.toFixed(2)).toBe("54.00");
    expect(doc.cess.toFixed(2)).toBe("0.00");
    expect(doc.grossAmount.toFixed(2)).toBe("418.00");
    expect(doc.lineTotal.toFixed(2)).toBe("454.00");

    const sumLine = (pick: (l: ReturnType<typeof calculateGstLine>) => Decimal) =>
      doc.lines.reduce((acc, l) => acc.plus(pick(l)), new Decimal(0));
    expect(doc.taxableAmount.eq(sumLine((l) => l.taxableAmount))).toBe(true);
    expect(doc.cgst.eq(sumLine((l) => l.cgst))).toBe(true);
    expect(doc.sgst.eq(sumLine((l) => l.sgst))).toBe(true);
    expect(doc.igst.eq(sumLine((l) => l.igst))).toBe(true);
    expect(doc.cess.eq(sumLine((l) => l.cess))).toBe(true);
    expect(doc.gst.eq(sumLine((l) => l.gst))).toBe(true);
    expect(doc.lineTotal.eq(sumLine((l) => l.lineTotal))).toBe(true);
    expect(doc.lineTotal.eq(doc.taxableAmount.plus(doc.cgst).plus(doc.sgst).plus(doc.igst).plus(doc.cess))).toBe(true);
    expect(doc.gst.eq(doc.cgst.plus(doc.sgst).plus(doc.igst))).toBe(true);
  });

  test("25. empty document produces all-zero totals", () => {
    const doc = calculateGstDocument([]);
    expect(doc.lines).toHaveLength(0);
    expect(doc.taxableAmount.toFixed(2)).toBe("0.00");
    expect(doc.gst.toFixed(2)).toBe("0.00");
    expect(doc.cgst.toFixed(2)).toBe("0.00");
    expect(doc.sgst.toFixed(2)).toBe("0.00");
    expect(doc.igst.toFixed(2)).toBe("0.00");
    expect(doc.cess.toFixed(2)).toBe("0.00");
    expect(doc.lineTotal.toFixed(2)).toBe("0.00");
  });

  test("document with cess: total = taxable + cgst + sgst + igst + cess", () => {
    const doc = calculateGstDocument([
      { taxability: "TAXABLE", taxMode: "EXCLUSIVE", sellerStateCode: "29", placeOfSupplyStateCode: "29", price: "1000", quantity: 1, gstRate: "18", cessRate: "1" },
    ]);
    expect(doc.lineTotal.toFixed(2)).toBe("1190.00");
    expect(doc.lineTotal.eq(doc.taxableAmount.plus(doc.cgst).plus(doc.sgst).plus(doc.igst).plus(doc.cess))).toBe(true);
  });
});