/**
 * InvoicePdfService (Phase 5.10).
 *
 * The ONLY place that turns a stored, immutable Invoice into a PDF buffer.
 * Authorization is delegated to InvoiceService.findByOrder (identical ownership
 * rules: CUSTOMER own order only, STAFF/ADMIN any, no existence leak). The data
 * is built from the FROZEN stored invoice + items — amounts are formatted, never
 * recalculated, and no live profiles/rates/payments are read.
 */
import { Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";
import { renderFinancialPdf } from "../pdf/pdf-renderer";
import { InvoiceService } from "./invoice.service";
import { buildInvoicePdfData, InvoiceForPdf } from "./invoice-pdf";

type InvoiceWithItems = Prisma.InvoiceGetPayload<{ include: { items: true } }>;

function toPdfInvoice(invoice: InvoiceWithItems): InvoiceForPdf {
  return {
    invoiceNumber: invoice.invoiceNumber,
    invoiceDate: invoice.invoiceDate,
    financialYear: invoice.financialYear,
    taxMode: invoice.taxMode,
    currency: invoice.currency,
    sellerLegalName: invoice.sellerLegalName,
    sellerTradeName: invoice.sellerTradeName,
    sellerGstin: invoice.sellerGstin,
    sellerPan: invoice.sellerPan,
    sellerAddressLine1: invoice.sellerAddressLine1,
    sellerAddressLine2: invoice.sellerAddressLine2,
    sellerCity: invoice.sellerCity,
    sellerState: invoice.sellerState,
    sellerPincode: invoice.sellerPincode,
    buyerFullName: invoice.buyerFullName,
    buyerBusinessName: invoice.buyerBusinessName,
    buyerGstin: invoice.buyerGstin,
    buyerEmail: invoice.buyerEmail,
    buyerPhone: invoice.buyerPhone,
    buyerAddressLine1: invoice.buyerAddressLine1,
    buyerAddressLine2: invoice.buyerAddressLine2,
    buyerCity: invoice.buyerCity,
    buyerState: invoice.buyerState,
    buyerPincode: invoice.buyerPincode,
    placeOfSupplyState: invoice.placeOfSupplyState,
    placeOfSupplyStateCode: invoice.placeOfSupplyStateCode,
    grossAmount: Number(invoice.grossAmount),
    taxableAmount: Number(invoice.taxableAmount),
    cgstAmount: Number(invoice.cgstAmount),
    sgstAmount: Number(invoice.sgstAmount),
    igstAmount: Number(invoice.igstAmount),
    cessAmount: Number(invoice.cessAmount),
    totalTax: Number(invoice.totalTax),
    totalAmount: Number(invoice.totalAmount),
    items: invoice.items.map((line) => ({
      medicineName: line.medicineName,
      manufacturerName: line.manufacturerName,
      packSize: line.packSize,
      hsnCode: line.hsnCode,
      quantity: line.quantity,
      unitPrice: Number(line.unitPrice),
      gstRate: line.gstRate != null ? Number(line.gstRate) : null,
      cessRate: line.cessRate != null ? Number(line.cessRate) : null,
      taxability: line.taxability,
      taxableAmount: Number(line.taxableAmount),
      cgstAmount: Number(line.cgstAmount),
      sgstAmount: Number(line.sgstAmount),
      igstAmount: Number(line.igstAmount),
      cessAmount: Number(line.cessAmount),
      totalTax: Number(line.totalTax),
      lineTotal: Number(line.lineTotal),
    })),
  };
}

@Injectable()
export class InvoicePdfService {
  constructor(private readonly invoiceService: InvoiceService) {}

  async renderForOrder(orderId: number, user: AuthenticatedUser): Promise<{ buffer: Buffer; fileFragment: string }> {
    const invoice = await this.invoiceService.findByOrder(orderId, user);
    if (!invoice) {
      throw new NotFoundException("No invoice has been issued for this order");
    }
    const output = await renderFinancialPdf(buildInvoicePdfData(toPdfInvoice(invoice)));
    return { buffer: output.buffer, fileFragment: output.fileFragment };
  }

  /**
   * Render the frozen invoice PDF by its own id — the register-scoped retrieve /
   * reprint path (STAFF/ADMIN only; the controller enforces that). Delegates the
   * existence check to InvoiceService.findById (404 when absent) and renders the
   * SAME frozen data as the order-scoped path — nothing is recalculated.
   */
  async renderById(invoiceId: number): Promise<{ buffer: Buffer; fileFragment: string }> {
    const invoice = await this.invoiceService.findById(invoiceId);
    const output = await renderFinancialPdf(buildInvoicePdfData(toPdfInvoice(invoice)));
    return { buffer: output.buffer, fileFragment: output.fileFragment };
  }
}