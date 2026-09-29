import { ReceiptItemMatchStatus } from "@prisma/client";
import {
  LOW_CONFIDENCE_THRESHOLD,
  validateStockReceipt,
  type ValidatableItem,
  type ValidatableReceipt,
} from "../receipt-validation";

/**
 * Validation tests (Phase 6, Phase 5).
 *
 * The rules under test are the ones that decide whether staff data is allowed to
 * become real inventory, so the negative cases matter as much as the positive
 * ones: a receipt with a missing batch, a missing medicine or an expired batch
 * must NOT be submittable, and a warning must never silently block work.
 */
const NOW = new Date("2026-09-15T00:00:00.000Z");

function goodItem(overrides: Partial<ValidatableItem> = {}): ValidatableItem {
  return {
    lineNumber: 1,
    medicineId: 101,
    matchStatus: ReceiptItemMatchStatus.MATCHED,
    productName: "Dolo 650",
    quantity: 100,
    freeQuantity: 0,
    batchNumber: "A123",
    mfgDate: new Date("2026-01-01T00:00:00.000Z"),
    expiryDate: new Date("2028-05-31T00:00:00.000Z"),
    mrp: 18,
    purchaseRate: 13.5,
    sellingPrice: 17,
    lineTotal: 1350,
    ...overrides,
  };
}

function goodReceipt(overrides: Partial<ValidatableReceipt> = {}): ValidatableReceipt {
  return {
    supplierId: 7,
    supplierName: "Sunrise Pharma",
    invoiceNumber: "INV-2026-0145",
    invoiceDate: new Date("2026-09-01T00:00:00.000Z"),
    items: [goodItem()],
    ...overrides,
  };
}

const codes = (issues: { code: string }[]) => issues.map((i) => i.code);

describe("validateStockReceipt", () => {
  it("passes a complete, reviewed receipt", () => {
    const result = validateStockReceipt(goodReceipt(), { now: NOW });
    expect(result.issues).toEqual([]);
    expect(result.canSubmit).toBe(true);
    expect(result.errorCount).toBe(0);
  });

  describe("medicine must be selected from the master catalogue", () => {
    it("blocks a line with no medicine chosen", () => {
      const result = validateStockReceipt(
        goodReceipt({ items: [goodItem({ medicineId: null })] }),
        { now: NOW },
      );
      expect(result.canSubmit).toBe(false);
      expect(codes(result.issues)).toContain("MEDICINE_NOT_SELECTED");
    });

    it("blocks a line still marked UNMATCHED", () => {
      const result = validateStockReceipt(
        goodReceipt({
          items: [
            goodItem({ matchStatus: ReceiptItemMatchStatus.UNMATCHED, medicineId: null }),
          ],
        }),
        { now: NOW },
      );
      expect(result.canSubmit).toBe(false);
      expect(codes(result.issues)).toContain("MEDICINE_UNMATCHED");
    });

    it("blocks a line still marked NEEDS_REVIEW", () => {
      const result = validateStockReceipt(
        goodReceipt({ items: [goodItem({ matchStatus: ReceiptItemMatchStatus.NEEDS_REVIEW })] }),
        { now: NOW },
      );
      expect(result.canSubmit).toBe(false);
      expect(codes(result.issues)).toContain("MEDICINE_NEEDS_REVIEW");
    });

    it("blocks a medicine id that no longer exists in the master", () => {
      const result = validateStockReceipt(goodReceipt(), {
        now: NOW,
        missingMedicineIds: [101],
      });
      expect(result.canSubmit).toBe(false);
      expect(codes(result.issues)).toContain("MEDICINE_NOT_FOUND");
    });
  });

  describe("quantity and batch traceability", () => {
    it("blocks a missing quantity", () => {
      const result = validateStockReceipt(
        goodReceipt({ items: [goodItem({ quantity: null })] }),
        { now: NOW },
      );
      expect(result.canSubmit).toBe(false);
      expect(codes(result.issues)).toContain("QUANTITY_MISSING");
    });

    it("blocks a zero or negative quantity", () => {
      for (const quantity of [0, -5]) {
        const result = validateStockReceipt(
          goodReceipt({ items: [goodItem({ quantity })] }),
          { now: NOW },
        );
        expect(result.canSubmit).toBe(false);
        expect(codes(result.issues)).toContain("QUANTITY_NOT_POSITIVE");
      }
    });

    it("blocks a fractional quantity, because stock is counted in whole units", () => {
      const result = validateStockReceipt(
        goodReceipt({ items: [goodItem({ quantity: 10.5 })] }),
        { now: NOW },
      );
      expect(result.canSubmit).toBe(false);
      expect(codes(result.issues)).toContain("QUANTITY_NOT_POSITIVE");
    });

    it("blocks a missing batch number -- every batch must be traceable", () => {
      const result = validateStockReceipt(
        goodReceipt({ items: [goodItem({ batchNumber: null })] }),
        { now: NOW },
      );
      expect(result.canSubmit).toBe(false);
      expect(codes(result.issues)).toContain("BATCH_MISSING");
    });
  });

  describe("expiry", () => {
    it("blocks a missing expiry date", () => {
      const result = validateStockReceipt(
        goodReceipt({ items: [goodItem({ expiryDate: null })] }),
        { now: NOW },
      );
      expect(result.canSubmit).toBe(false);
      expect(codes(result.issues)).toContain("EXPIRY_MISSING");
    });

    it("blocks an already-expired batch", () => {
      const result = validateStockReceipt(
        goodReceipt({ items: [goodItem({ expiryDate: new Date("2026-09-01T00:00:00.000Z") })] }),
        { now: NOW },
      );
      expect(result.canSubmit).toBe(false);
      expect(codes(result.issues)).toContain("EXPIRY_IN_PAST");
    });

    it("WARNs but does not block for a batch expiring within 90 days", () => {
      const result = validateStockReceipt(
        goodReceipt({ items: [goodItem({ expiryDate: new Date("2026-10-01T00:00:00.000Z") })] }),
        { now: NOW },
      );
      expect(result.canSubmit).toBe(true);
      expect(codes(result.issues)).toContain("EXPIRY_NEAR");
      expect(result.warningCount).toBeGreaterThan(0);
    });

    it("blocks a manufacturing date after the expiry date", () => {
      const result = validateStockReceipt(
        goodReceipt({
          items: [
            goodItem({
              mfgDate: new Date("2028-06-01T00:00:00.000Z"),
              expiryDate: new Date("2028-05-31T00:00:00.000Z"),
            }),
          ],
        }),
        { now: NOW },
      );
      expect(result.canSubmit).toBe(false);
      expect(codes(result.issues)).toContain("MFG_AFTER_EXPIRY");
    });
  });

  describe("pricing", () => {
    it("blocks a missing MRP or purchase rate", () => {      const noMrp = validateStockReceipt(
        goodReceipt({ items: [goodItem({ mrp: null })] }),
        { now: NOW },
      );
      expect(noMrp.canSubmit).toBe(false);
      expect(codes(noMrp.issues)).toContain("MRP_MISSING");

      const noRate = validateStockReceipt(
        goodReceipt({ items: [goodItem({ purchaseRate: null })] }),
        { now: NOW },
      );
      expect(noRate.canSubmit).toBe(false);
      expect(codes(noRate.issues)).toContain("PURCHASE_RATE_MISSING");
    });

    it("blocks a purchase rate above the MRP, which is physically impossible", () => {
      const result = validateStockReceipt(
        goodReceipt({ items: [goodItem({ mrp: 18, purchaseRate: 20 })] }),
        { now: NOW },
      );
      expect(result.canSubmit).toBe(false);
      expect(codes(result.issues)).toContain("PURCHASE_RATE_ABOVE_MRP");
    });

    it("blocks a missing selling price rather than defaulting it to the MRP", () => {
      // A supplier bill never carries OUR retail price, so it cannot be
      // inferred -- it must be entered by a human.
      const result = validateStockReceipt(
        goodReceipt({ items: [goodItem({ sellingPrice: null })] }),
        { now: NOW },
      );
      expect(result.canSubmit).toBe(false);
      expect(codes(result.issues)).toContain("SELLING_PRICE_MISSING");
    });

    it("blocks a non-positive selling price", () => {
      const result = validateStockReceipt(
        goodReceipt({ items: [goodItem({ sellingPrice: 0 })] }),
        { now: NOW },
      );
      expect(result.canSubmit).toBe(false);
      expect(codes(result.issues)).toContain("SELLING_PRICE_NOT_POSITIVE");
    });

    it("WARNs but does not block when a printed line total does not multiply out", () => {
      const result = validateStockReceipt(
        goodReceipt({ items: [goodItem({ quantity: 100, purchaseRate: 13.5, lineTotal: 999 })] }),
        { now: NOW },
      );
      expect(result.canSubmit).toBe(true);
      expect(codes(result.issues)).toContain("LINE_TOTAL_MISMATCH");
    });

    it("tolerates printed rounding within one currency unit", () => {
      const result = validateStockReceipt(
        goodReceipt({ items: [goodItem({ quantity: 3, purchaseRate: 10.005, lineTotal: 30 })] }),
        { now: NOW },
      );
      expect(codes(result.issues)).not.toContain("LINE_TOTAL_MISMATCH");
    });
  });

  describe("receipt header", () => {
    it("blocks a missing supplier", () => {
      const result = validateStockReceipt(
        goodReceipt({ supplierId: null, supplierName: null }),
        { now: NOW },
      );
      expect(result.canSubmit).toBe(false);
      expect(codes(result.issues)).toContain("SUPPLIER_MISSING");
    });

    it("blocks a missing invoice number, because duplicate detection depends on it", () => {
      const result = validateStockReceipt(goodReceipt({ invoiceNumber: null }), { now: NOW });
      expect(result.canSubmit).toBe(false);
      expect(codes(result.issues)).toContain("INVOICE_NUMBER_MISSING");
    });

    it("blocks a receipt with no lines at all", () => {
      const result = validateStockReceipt(goodReceipt({ items: [] }), { now: NOW });
      expect(result.canSubmit).toBe(false);
      expect(codes(result.issues)).toContain("NO_LINES");
    });
  });

  describe("warnings never block work", () => {
    it("WARNs on a duplicate invoice for the same supplier but still allows submission", () => {
      const result = validateStockReceipt(goodReceipt(), {
        now: NOW,
        duplicateInvoice: { receiptId: 4, receiptNumber: "SR-0004", status: "APPROVED" },
      });
      expect(result.canSubmit).toBe(true);
      expect(codes(result.issues)).toContain("DUPLICATE_INVOICE");
    });

    it("WARNs when the same document was uploaded before", () => {
      const result = validateStockReceipt(goodReceipt(), {
        now: NOW,
        duplicateDocumentReceipts: [{ receiptId: 9, receiptNumber: "SR-0009" }],
      });
      expect(result.canSubmit).toBe(true);
      expect(codes(result.issues)).toContain("DUPLICATE_DOCUMENT");
    });

    it("WARNs on a discontinued master medicine but still allows submission", () => {
      const result = validateStockReceipt(goodReceipt(), {
        now: NOW,
        discontinuedMedicineIds: [101],
      });
      expect(result.canSubmit).toBe(true);
      expect(codes(result.issues)).toContain("MEDICINE_DISCONTINUED");
    });

    it("WARNs on a low-confidence extraction, per line and per header field", () => {
      const result = validateStockReceipt(goodReceipt(), {
        now: NOW,
        lowConfidenceFields: [
          { lineNumber: 1, field: "batchNumber", confidence: LOW_CONFIDENCE_THRESHOLD - 0.2 },
          { lineNumber: null, field: "invoiceNumber", confidence: 0.4 },
        ],
      });
      expect(result.canSubmit).toBe(true);
      const low = result.issues.filter((i) => i.code === "LOW_CONFIDENCE");
      expect(low).toHaveLength(2);
      expect(low.some((i) => i.lineNumber === 1)).toBe(true);
      expect(low.some((i) => i.lineNumber === null)).toBe(true);
    });

    it("does not warn about a confidence value that is high enough", () => {
      const result = validateStockReceipt(goodReceipt(), {
        now: NOW,
        lowConfidenceFields: [
          { lineNumber: 1, field: "batchNumber", confidence: LOW_CONFIDENCE_THRESHOLD },
        ],
      });
      expect(codes(result.issues)).not.toContain("LOW_CONFIDENCE");
    });
  });

  describe("issue shape", () => {
    it("carries the line number and field so the UI can highlight the row", () => {
      const result = validateStockReceipt(
        goodReceipt({ items: [goodItem(), goodItem({ lineNumber: 2, batchNumber: null })] }),
        { now: NOW },
      );
      const issue = result.issues.find((i) => i.code === "BATCH_MISSING")!;
      expect(issue.lineNumber).toBe(2);
      expect(issue.field).toBe("batchNumber");
      expect(issue.severity).toBe("ERROR");
    });

    it("counts errors and warnings separately", () => {
      const result = validateStockReceipt(
        goodReceipt({ items: [goodItem({ batchNumber: null })] }),
        { now: NOW, discontinuedMedicineIds: [101] },
      );
      expect(result.errorCount).toBe(1);
      expect(result.warningCount).toBe(1);
      expect(result.canSubmit).toBe(false);
    });

    it("reports an error on EVERY bad line, not just the first", () => {
      const result = validateStockReceipt(
        goodReceipt({
          items: [
            goodItem({ lineNumber: 1, quantity: null }),
            goodItem({ lineNumber: 2, expiryDate: null }),
            goodItem({ lineNumber: 3, batchNumber: null }),
          ],
        }),
        { now: NOW },
      );
      expect(result.errorCount).toBe(3);
      expect(result.issues.map((i) => i.lineNumber).sort()).toEqual([1, 2, 3]);
    });
  });

  it("accepts a Prisma.Decimal as well as a number for money", () => {
    const result = validateStockReceipt(
      goodReceipt({
        items: [
          goodItem({ mrp: "18.00", purchaseRate: "13.50", lineTotal: "1350.00" } as never),
        ],
      }),
      { now: NOW },
    );
    expect(result.canSubmit).toBe(true);
  });
});
