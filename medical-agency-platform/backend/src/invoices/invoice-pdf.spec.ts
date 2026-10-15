import { Role } from "@prisma/client";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";
import { InvoiceService } from "./invoice.service";
import { buildInvoicePdfData, InvoiceForPdf } from "./invoice-pdf";
import { InvoicePdfService } from "./invoice-pdf.service";

const staffUser: AuthenticatedUser = { id: 1, email: "s@x.com", role: Role.STAFF, fullName: "S", phone: null, isActive: true };

function invoiceForPdf(overrides: Partial<InvoiceForPdf> = {}): InvoiceForPdf {
  return {
    invoiceNumber: "INV/2026-27/000001",
    invoiceDate: new Date("2026-09-23T00:00:00Z"),
    financialYear: "2026-27",
    taxMode: "EXCLUSIVE",
    currency: "INR",
    sellerLegalName: "Acme Chemists Pvt Ltd",
    sellerTradeName: "Acme Chemists",
    sellerGstin: "27SNAP1234F1Z5",
    sellerPan: "SNAPF1234F",
    sellerAddressLine1: "12 MG Road",
    sellerAddressLine2: "Near Central Mall",
    sellerCity: "Pune",
    sellerState: "Maharashtra",
    sellerPincode: "411001",
    buyerFullName: "Rahul Sharma",
    buyerBusinessName: "Rahul Traders",
    buyerGstin: "29SNAP1234F1Z7",
    buyerEmail: "rahul@example.com",
    buyerPhone: "+919876543210",
    buyerAddressLine1: "Flat 12, Sunrise Apartments",
    buyerAddressLine2: null,
    buyerCity: "Bengaluru",
    buyerState: "Karnataka",
    buyerPincode: "560001",
    placeOfSupplyState: "Maharashtra",
    placeOfSupplyStateCode: "27",
    grossAmount: 130,
    taxableAmount: 130,
    cgstAmount: 9.75,
    sgstAmount: 9.75,
    igstAmount: 0,
    cessAmount: 0,
    totalTax: 19.5,
    totalAmount: 149.5,
    items: [
      {
        medicineName: "Paracetamol 500",
        manufacturerName: "Acme Pharma",
        packSize: "10 Tablets",
        hsnCode: "3004",
        quantity: 2,
        unitPrice: 50,
        gstRate: 18,
        cessRate: null,
        taxability: "TAXABLE",
        taxableAmount: 100,
        cgstAmount: 9,
        sgstAmount: 9,
        igstAmount: 0,
        cessAmount: 0,
        totalTax: 18,
        lineTotal: 118,
      },
      {
        medicineName: "Amoxicillin 250",
        manufacturerName: "Beta Labs",
        packSize: "Capsules",
        hsnCode: "3005",
        quantity: 1,
        unitPrice: 30,
        gstRate: 5,
        cessRate: null,
        taxability: "TAXABLE",
        taxableAmount: 30,
        cgstAmount: 0.75,
        sgstAmount: 0.75,
        igstAmount: 0,
        cessAmount: 0,
        totalTax: 1.5,
        lineTotal: 31.5,
      },
    ],
    ...overrides,
  };
}

describe("buildInvoicePdfData — pure frozen-string mapping", () => {
  it("flattens the stored invoice onto the PdfDocumentData contract without arithmetic", () => {
    const data = buildInvoicePdfData(invoiceForPdf());

    expect(data.title).toBe("TAX INVOICE");
    expect(data.documentNumber).toBe("INV/2026-27/000001");
    expect(data.subtitle).toContain("2026-27");
    expect(data.meta).toEqual([
      { label: "Financial Year", value: "2026-27" },
      { label: "Tax Mode", value: "EXCLUSIVE" },
      { label: "Currency", value: "INR" },
    ]);

    // Seller block is the stored seller snapshot, formatted only.
    expect(data.seller.lines[0]).toBe("Acme Chemists Pvt Ltd");
    expect(data.seller.lines).toContain("GSTIN: 27SNAP1234F1Z5");
    expect(data.buyer.lines).toContain(`Attn: Rahul Sharma`);

    // Line rows are already-formatted display cells (no money math here).
    expect(data.rows).toHaveLength(2);
    expect(data.rows[0].cells).toEqual([
      "1",
      "Paracetamol 500",
      "3004",
      "2",
      "50.00",
      "100.00",
      "9.00",
      "9.00",
      "0.00",
      "0.00",
      "118.00",
    ]);
    expect(data.rows[0].sub).toBe("Acme Pharma · 10 Tablets · GST 18%");

    // Totals + grand total are the stored totals, formatted for display.
    expect(data.totals.find((t) => t.label === "Total Tax")?.value).toBe("19.50");
    expect(data.grandTotalLabel).toBe("Grand Total");
    expect(data.grandTotal).toBe("149.50");
  });

  it("drops empty identity lines and never invents a rate for untaxed lines", () => {
    const data = buildInvoicePdfData(
      invoiceForPdf({
        sellerTradeName: null,
        sellerPan: null,
        buyerGstin: null,
        items: [
          {
            medicineName: "Homeo Drops",
            manufacturerName: "Bio Labs",
            packSize: "30ml",
            hsnCode: null,
            quantity: 2,
            unitPrice: 50,
            gstRate: null,
            cessRate: null,
            taxability: "EXEMPT",
            taxableAmount: 100,
            cgstAmount: 0,
            sgstAmount: 0,
            igstAmount: 0,
            cessAmount: 0,
            totalTax: 0,
            lineTotal: 100,
          },
        ],
      }),
    );

    expect(data.seller.lines.some((l) => l.startsWith("Trade Name:"))).toBe(false);
    expect(data.seller.lines.some((l) => l.startsWith("PAN:"))).toBe(false);
    expect(data.buyer.lines.some((l) => l.startsWith("GSTIN:"))).toBe(false);
    expect(data.rows[0].cells[2]).toBe("—"); // null HSN stays a placeholder, not "0"
    expect(data.rows[0].sub).toBe("Bio Labs · 30ml · EXEMPT"); // stored status, never GST 0%
  });
});

describe("InvoicePdfService — authorization reuse + rendering", () => {
  it("delegates authorization/data loading to InvoiceService.findByOrder and renders a real PDF", async () => {
    const findByOrder = jest.fn().mockResolvedValue({
      invoiceNumber: "INV/2026-27/000001",
      invoiceDate: new Date("2026-09-23T00:00:00Z"),
      financialYear: "2026-27",
      taxMode: "EXCLUSIVE",
      currency: "INR",
      sellerLegalName: "Acme Chemists Pvt Ltd",
      sellerTradeName: null,
      sellerGstin: "27SNAP1234F1Z5",
      sellerPan: null,
      sellerAddressLine1: "12 MG Road",
      sellerAddressLine2: null,
      sellerCity: "Pune",
      sellerState: "Maharashtra",
      sellerPincode: "411001",
      buyerFullName: "Rahul Sharma",
      buyerBusinessName: null,
      buyerGstin: null,
      buyerEmail: null,
      buyerPhone: null,
      buyerAddressLine1: "Flat 12",
      buyerAddressLine2: null,
      buyerCity: "Bengaluru",
      buyerState: "Karnataka",
      buyerPincode: "560001",
      placeOfSupplyState: "Maharashtra",
      placeOfSupplyStateCode: "27",
      grossAmount: 130,
      taxableAmount: 130,
      cgstAmount: 9.75,
      sgstAmount: 9.75,
      igstAmount: 0,
      cessAmount: 0,
      totalTax: 19.5,
      totalAmount: 149.5,
      items: [
        {
          medicineName: "Paracetamol 500",
          manufacturerName: "Acme Pharma",
          packSize: "10 Tablets",
          hsnCode: "3004",
          quantity: 2,
          unitPrice: 50,
          gstRate: 18,
          cessRate: null,
          taxability: "TAXABLE",
          taxableAmount: 100,
          cgstAmount: 9,
          sgstAmount: 9,
          igstAmount: 0,
          cessAmount: 0,
          totalTax: 18,
          lineTotal: 118,
        },
      ],
    });
    const invoiceService = { findByOrder } as unknown as InvoiceService;
    const service = new InvoicePdfService(invoiceService);

    const result = await service.renderForOrder(7, staffUser);

    expect(findByOrder).toHaveBeenCalledTimes(1);
    expect(findByOrder).toHaveBeenCalledWith(7, staffUser);
    expect(Buffer.isBuffer(result.buffer)).toBe(true);
    expect(result.buffer.length).toBeGreaterThan(0);
    expect(result.buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(result.fileFragment).toBe("INV-2026-27-000001");
  });

  it("throws NotFoundException when the order has no invoice yet", async () => {
    const invoiceService = { findByOrder: jest.fn().mockResolvedValue(null) } as unknown as InvoiceService;
    const service = new InvoicePdfService(invoiceService);

    await expect(service.renderForOrder(7, staffUser)).rejects.toMatchObject({ status: 404 });
  });
});