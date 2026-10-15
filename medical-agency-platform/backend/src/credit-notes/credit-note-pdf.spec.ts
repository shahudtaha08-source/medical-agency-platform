import { Role } from "@prisma/client";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";
import { CreditNotesService } from "./credit-notes.service";
import { buildCreditNotePdfData, CreditNoteForPdf } from "./credit-note-pdf";
import { CreditNotePdfService } from "./credit-note-pdf.service";

const adminUser: AuthenticatedUser = { id: 2, email: "a@x.com", role: Role.ADMIN, fullName: "A", phone: null, isActive: true };

function creditNoteForPdf(overrides: Partial<CreditNoteForPdf> = {}): CreditNoteForPdf {
  return {
    creditNoteNumber: "CN/2026-27/000001",
    issuedAt: new Date("2026-09-23T00:00:00Z"),
    financialYear: "2026-27",
    currency: "INR",
    reason: "Full refund of the invoice amount",
    originalInvoiceNumber: "INV/2026-27/000001",
    originalInvoiceDate: new Date("2026-09-22T00:00:00Z"),
    sellerLegalName: "Acme Chemists Pvt Ltd",
    sellerTradeName: null,
    sellerGstin: "27SNAP1234F1Z5",
    sellerPan: "SNAPF1234F",
    sellerAddressLine1: "12 MG Road",
    sellerAddressLine2: null,
    sellerCity: "Pune",
    sellerState: "Maharashtra",
    sellerPincode: "411001",
    buyerFullName: "Rahul Sharma",
    buyerBusinessName: null,
    buyerGstin: null,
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
    ],
    ...overrides,
  };
}

describe("buildCreditNotePdfData — pure frozen-string mapping", () => {
  it("reverses the stored credit note into the display contract without recomputation", () => {
    const data = buildCreditNotePdfData(creditNoteForPdf());

    expect(data.title).toBe("CREDIT NOTE");
    expect(data.documentNumber).toBe("CN/2026-27/000001");
    expect(data.subtitle).toContain("INV/2026-27/000001");
    expect(data.meta.find((m) => m.label === "Reason")?.value).toBe("Full refund of the invoice amount");

    expect(data.seller.lines).toContain("GSTIN: 27SNAP1234F1Z5");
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
    expect(data.grandTotalLabel).toBe("Total Credit");
    expect(data.grandTotal).toBe("149.50");
  });
});

describe("CreditNotePdfService — authorization reuse + rendering", () => {
  it("delegates to CreditNotesService.findByOrder and renders a real PDF", async () => {
    const findByOrder = jest.fn().mockResolvedValue({
      creditNoteNumber: "CN/2026-27/000001",
      issuedAt: new Date("2026-09-23T00:00:00Z"),
      financialYear: "2026-27",
      currency: "INR",
      reason: "Full refund of the invoice amount",
      originalInvoiceNumber: "INV/2026-27/000001",
      originalInvoiceDate: new Date("2026-09-22T00:00:00Z"),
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
    const creditNotesService = { findByOrder } as unknown as CreditNotesService;
    const service = new CreditNotePdfService(creditNotesService);

    const result = await service.renderForOrder(7, adminUser);

    expect(findByOrder).toHaveBeenCalledTimes(1);
    expect(findByOrder).toHaveBeenCalledWith(7, adminUser);
    expect(Buffer.isBuffer(result.buffer)).toBe(true);
    expect(result.buffer.length).toBeGreaterThan(0);
    expect(result.buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(result.fileFragment).toBe("CN-2026-27-000001");
  });

  it("throws NotFoundException when the order has no credit note yet", async () => {
    const creditNotesService = { findByOrder: jest.fn().mockResolvedValue(null) } as unknown as CreditNotesService;
    const service = new CreditNotePdfService(creditNotesService);

    await expect(service.renderForOrder(7, adminUser)).rejects.toMatchObject({ status: 404 });
  });
});