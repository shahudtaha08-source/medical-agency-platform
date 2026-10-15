import { PdfDocumentData } from "./pdf-types";
import { renderFinancialPdf } from "./pdf-renderer";

/**
 * Phase 5.10 — renderer fixture test.
 *
 * Uses the ACTUAL PdfDocumentData contract and the REAL pdfkit pipeline. It
 * asserts the output shape only (buffer, non-zero size, %PDF magic, page
 * count) — exact byte determinism is out of scope by design.
 */

function invoiceFixture(overrides: Partial<PdfDocumentData> = {}): PdfDocumentData {
  return {
    title: "TAX INVOICE",
    subtitle: "GST Invoice · Financial Year 2026-27",
    documentNumberLabel: "Invoice No",
    documentNumber: "INV/2026-27/000001",
    documentDateLabel: "Invoice Date",
    documentDate: new Date("2026-09-23T00:00:00Z"),
    meta: [
      { label: "Financial Year", value: "2026-27" },
      { label: "Tax Mode", value: "EXCLUSIVE" },
      { label: "Currency", value: "INR" },
    ],
    seller: {
      title: "Seller",
      lines: [
        "Acme Chemists Pvt Ltd",
        "GSTIN: 27SNAP1234F1Z5",
        "PAN: SNAPF1234F",
        "12 MG Road, Near Central Mall, Pune, Maharashtra 411001",
      ],
    },
    buyer: {
      title: "Buyer",
      lines: [
        "Rahul Traders",
        "Attn: Rahul Sharma",
        "GSTIN: 29SNAP1234F1Z7",
        "Flat 12, Sunrise Apartments, Bengaluru, Karnataka 560001",
        "Email: rahul@example.com",
        "Phone: +919876543210",
      ],
    },
    pos: {
      title: "Place of Supply",
      lines: ["Maharashtra", "State Code: 27"],
    },
    columns: [
      { header: "#", width: 14, align: "center" },
      { header: "Item", width: 130, align: "left" },
      { header: "HSN", width: 38, align: "center" },
      { header: "Qty", width: 22, align: "right" },
      { header: "Rate", width: 38, align: "right" },
      { header: "Taxable", width: 44, align: "right" },
      { header: "CGST", width: 38, align: "right" },
      { header: "SGST", width: 38, align: "right" },
      { header: "IGST", width: 38, align: "right" },
      { header: "Cess", width: 34, align: "right" },
      { header: "Total", width: 58, align: "right" },
    ],
    rows: [
      {
        cells: ["1", "Paracetamol 500", "3004", "2", "50.00", "100.00", "9.00", "9.00", "0.00", "0.00", "118.00"],
        sub: "Acme Pharma · 10 Tablets · GST 18%",
      },
      {
        cells: ["2", "Amoxicillin 250", "3005", "1", "30.00", "30.00", "0.75", "0.75", "0.00", "0.00", "31.50"],
        sub: "Beta Labs · Capsules · GST 5%",
      },
    ],
    totals: [
      { label: "Gross Amount", value: "130.00" },
      { label: "Taxable Amount", value: "130.00" },
      { label: "CGST", value: "9.75" },
      { label: "SGST", value: "9.75" },
      { label: "IGST", value: "0.00" },
      { label: "Cess", value: "0.00" },
      { label: "Total Tax", value: "19.50" },
    ],
    grandTotalLabel: "Grand Total",
    grandTotal: "149.50",
    footnote: "This is a system-generated tax invoice and does not require a signature or stamp.",
    footerNote: "Seller: Acme Chemists Pvt Ltd · GSTIN: 27SNAP1234F1Z5",
    ...overrides,
  };
}

describe("renderFinancialPdf — in-memory fixture", () => {
  it("resolves to a real PDF buffer for a normal single-page invoice", async () => {
    const output = await renderFinancialPdf(invoiceFixture());

    expect(output).toBeDefined();
    expect(Buffer.isBuffer(output.buffer)).toBe(true);
    expect(output.buffer.length).toBeGreaterThan(0);
    expect(output.buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(output.pageCount).toBeGreaterThanOrEqual(1);
    expect(output.fileFragment).toBe("INV-2026-27-000001");
  });

  it("rejects nothing and reports a pageCount > 1 when many rows overflow one page", async () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({
      cells: [String(i + 1), `Medicine Line ${i + 1} Long Name`, "3004", "1", "10.00", "10.00", "0.90", "0.90", "0.00", "0.00", "11.80"],
      sub: `Mfr Inc · Pack · GST 18%`,
    }));
    const output = await renderFinancialPdf(invoiceFixture({ rows }));

    expect(Buffer.isBuffer(output.buffer)).toBe(true);
    expect(output.buffer.length).toBeGreaterThan(0);
    expect(output.buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(output.pageCount).toBeGreaterThan(1);
  });

  it("derives a safe file fragment for a document number with slashes and spaces", async () => {
    const output = await renderFinancialPdf(invoiceFixture({ documentNumber: "CN / 2026-27 / 1" }));
    expect(output.fileFragment).toBe("CN-2026-27-1");
  });
});