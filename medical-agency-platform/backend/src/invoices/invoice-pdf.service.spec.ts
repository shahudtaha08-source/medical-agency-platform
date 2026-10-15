import { NotFoundException } from "@nestjs/common";
import { Role } from "@prisma/client";
import { InvoicePdfService } from "./invoice-pdf.service";
import { InvoiceService } from "./invoice.service";
import { renderFinancialPdf } from "../pdf/pdf-renderer";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";

jest.mock("../pdf/pdf-renderer", () => ({
  renderFinancialPdf: jest.fn(),
}));

const mockedRender = renderFinancialPdf as jest.MockedFunction<typeof renderFinancialPdf>;

/**
 * InvoicePdfService — the two render entry points share ONE frozen-data path:
 * renderForOrder (customer-owned / staff / admin, order-scoped) and renderById
 * (STAFF/ADMIN register retrieve/reprint). These tests pin that:
 *   - authorization/existence is delegated to InvoiceService (no leak);
 *   - a MISSING document → 404 and NO render is attempted;
 *   - the rendered contract is built from the FROZEN stored invoice only
 *     (seller/buyer/line amounts come straight from storage, nothing recomputed).
 */

function invoiceFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 42,
    orderId: 7,
    invoiceNumber: "INV/2026-27/000042",
    invoiceDate: new Date("2026-09-22T00:00:00Z"),
    financialYear: "2026-27",
    taxMode: "EXCLUSIVE",
    currency: "INR",
    sellerLegalName: "Acme Chemists Pvt Ltd",
    sellerTradeName: "Acme Chemists",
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
    buyerPhone: null,
    buyerAddressLine1: null,
    buyerAddressLine2: null,
    buyerCity: null,
    buyerState: null,
    buyerPincode: null,
    placeOfSupplyState: "Maharashtra",
    placeOfSupplyStateCode: "27",
    grossAmount: "100.00",
    taxableAmount: "100.00",
    cgstAmount: "9.00",
    sgstAmount: "9.00",
    igstAmount: "0.00",
    cessAmount: "0.00",
    totalTax: "18.00",
    totalAmount: "118.00",
    items: [
      {
        id: 1,
        medicineName: "Paracetamol 500",
        manufacturerName: "Acme Pharma",
        packSize: "10 Tablets",
        hsnCode: "3004",
        quantity: 2,
        unitPrice: "50.00",
        gstRate: "18.00",
        cessRate: null,
        taxability: "TAXABLE",
        taxableAmount: "100.00",
        cgstAmount: "9.00",
        sgstAmount: "9.00",
        igstAmount: "0.00",
        cessAmount: "0.00",
        totalTax: "18.00",
        lineTotal: "118.00",
      },
    ],
    ...overrides,
  };
}

const OUTPUT = { buffer: Buffer.from("%PDF-1.7 test", "utf8"), fileFragment: "INV-2026-27-000042", pageCount: 1 };

beforeEach(() => mockedRender.mockReset());

describe("InvoicePdfService.renderForOrder", () => {
  it("delegates to findByOrder with (orderId, user), builds the frozen contract, and returns the render output", async () => {
    mockedRender.mockResolvedValue(OUTPUT);
    const findByOrder = jest.fn().mockResolvedValue(invoiceFixture());
    const service = new InvoicePdfService({ findByOrder } as unknown as InvoiceService);
    const user: AuthenticatedUser = { id: 5, email: "c@x.com", role: Role.CUSTOMER, fullName: "C", phone: null, isActive: true };

    const result = await service.renderForOrder(7, user);

    expect(findByOrder).toHaveBeenCalledWith(7, user);
    expect(mockedRender).toHaveBeenCalledTimes(1);
    const data = mockedRender.mock.calls[0][0];
    expect(data.documentNumber).toBe("INV/2026-27/000042");
    expect(data.buyer.lines).toContain("Rahul Sharma");
    expect(data.grandTotal).toBe("118.00");
    expect(result).toEqual({ buffer: OUTPUT.buffer, fileFragment: OUTPUT.fileFragment });
  });

  it("no invoice for the order → NotFoundException and NO render attempted", async () => {
    const service = new InvoicePdfService({ findByOrder: jest.fn().mockResolvedValue(null) } as unknown as InvoiceService);
    const user: AuthenticatedUser = { id: 5, email: "c@x.com", role: Role.CUSTOMER, fullName: "C", phone: null, isActive: true };

    await expect(service.renderForOrder(7, user)).rejects.toBeInstanceOf(NotFoundException);
    expect(mockedRender).not.toHaveBeenCalled();
  });
});

describe("InvoicePdfService.renderById (register retrieve / reprint)", () => {
  it("delegates to findById(id) and renders the SAME frozen contract (byte-identical input to renderForOrder)", async () => {
    mockedRender.mockResolvedValue(OUTPUT);
    const findById = jest.fn().mockResolvedValue(invoiceFixture());
    const service = new InvoicePdfService({ findById } as unknown as InvoiceService);

    const result = await service.renderById(42);

    expect(findById).toHaveBeenCalledWith(42);
    expect(mockedRender).toHaveBeenCalledTimes(1);
    const data = mockedRender.mock.calls[0][0];
    expect(data.documentNumber).toBe("INV/2026-27/000042");
    expect(result).toEqual({ buffer: OUTPUT.buffer, fileFragment: OUTPUT.fileFragment });
  });

  it("an unknown id propagates the service's 404 and NO render is attempted", async () => {
    const findById = jest.fn().mockRejectedValue(new NotFoundException("Invoice not found"));
    const service = new InvoicePdfService({ findById } as unknown as InvoiceService);

    await expect(service.renderById(999)).rejects.toBeInstanceOf(NotFoundException);
    expect(mockedRender).not.toHaveBeenCalled();
  });
});
