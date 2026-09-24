/**
 * CreditNotePdfService (Phase 5.10).
 *
 * The ONLY place that turns a stored, immutable CreditNote into a PDF buffer.
 * Authorization is delegated to CreditNotesService.findByOrder (identical
 * ownership rules: CUSTOMER own order only, STAFF/ADMIN any, no existence
 * leak). The data is built from the FROZEN stored credit note + reversed
 * items — amounts are formatted, never recomputed, and no invoice/payment/
 * profile is re-read.
 */
import { Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";
import { renderFinancialPdf } from "../pdf/pdf-renderer";
import { CreditNotesService } from "./credit-notes.service";
import { buildCreditNotePdfData, CreditNoteForPdf } from "./credit-note-pdf";

type CreditNoteWithItems = Prisma.CreditNoteGetPayload<{ include: { items: true } }>;

function toPdfCreditNote(creditNote: CreditNoteWithItems): CreditNoteForPdf {
  return {
    creditNoteNumber: creditNote.creditNoteNumber,
    issuedAt: creditNote.issuedAt,
    financialYear: creditNote.financialYear,
    currency: creditNote.currency,
    reason: creditNote.reason,
    originalInvoiceNumber: creditNote.originalInvoiceNumber,
    originalInvoiceDate: creditNote.originalInvoiceDate,
    sellerLegalName: creditNote.sellerLegalName,
    sellerTradeName: creditNote.sellerTradeName,
    sellerGstin: creditNote.sellerGstin,
    sellerPan: creditNote.sellerPan,
    sellerAddressLine1: creditNote.sellerAddressLine1,
    sellerAddressLine2: creditNote.sellerAddressLine2,
    sellerCity: creditNote.sellerCity,
    sellerState: creditNote.sellerState,
    sellerPincode: creditNote.sellerPincode,
    buyerFullName: creditNote.buyerFullName,
    buyerBusinessName: creditNote.buyerBusinessName,
    buyerGstin: creditNote.buyerGstin,
    buyerEmail: creditNote.buyerEmail,
    buyerPhone: creditNote.buyerPhone,
    buyerAddressLine1: creditNote.buyerAddressLine1,
    buyerAddressLine2: creditNote.buyerAddressLine2,
    buyerCity: creditNote.buyerCity,
    buyerState: creditNote.buyerState,
    buyerPincode: creditNote.buyerPincode,
    placeOfSupplyState: creditNote.placeOfSupplyState,
    placeOfSupplyStateCode: creditNote.placeOfSupplyStateCode,
    grossAmount: Number(creditNote.grossAmount),
    taxableAmount: Number(creditNote.taxableAmount),
    cgstAmount: Number(creditNote.cgstAmount),
    sgstAmount: Number(creditNote.sgstAmount),
    igstAmount: Number(creditNote.igstAmount),
    cessAmount: Number(creditNote.cessAmount),
    totalTax: Number(creditNote.totalTax),
    totalAmount: Number(creditNote.totalAmount),
    items: creditNote.items.map((line) => ({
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
export class CreditNotePdfService {
  constructor(private readonly creditNotesService: CreditNotesService) {}

  async renderForOrder(orderId: number, user: AuthenticatedUser): Promise<{ buffer: Buffer; fileFragment: string }> {
    const creditNote = await this.creditNotesService.findByOrder(orderId, user);
    if (!creditNote) {
      throw new NotFoundException("No credit note has been issued for this order");
    }
    const output = await renderFinancialPdf(buildCreditNotePdfData(toPdfCreditNote(creditNote)));
    return { buffer: output.buffer, fileFragment: output.fileFragment };
  }
}