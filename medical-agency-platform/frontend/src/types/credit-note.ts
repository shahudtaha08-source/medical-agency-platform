import type { InvoiceItemTaxability, InvoiceTaxMode } from "./invoice";
import type { RegisterMeta, RegisterQueryBase } from "./register";

/**
 * GST Credit Note (Phase 5.9 — Credit Note Foundation).
 *
 * A frozen, computed credit note for an order, created by the backend
 * CreditNotesService and read back exactly as stored. Every tax figure is the
 * ORIGINAL invoice's value reversed verbatim (copied, never recomputed).
 * Monetary fields are fixed 2-decimal strings and nullable fields may be null —
 * client data is still pending. Type fields intentionally reuse the invoice
 * types so the tax mode / taxability vocabulary can never drift.
 */

export interface CreditNoteItem {
  id: number;
  creditNoteId: number;
  invoiceItemId: number | null;
  medicineId: number | null;
  medicineName: string;
  manufacturerName: string;
  packSize: string;
  hsnCode: string | null;
  quantity: number;
  unitPrice: string;
  taxability: InvoiceItemTaxability;
  gstRate: string | null;
  cessRate: string | null;
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  cessAmount: string;
  totalTax: string;
  lineTotal: string;
  createdAt: string;
}

export interface CreditNote {
  id: number;
  creditNoteNumber: string;
  financialYear: string;
  issuedAt: string;
  taxMode: InvoiceTaxMode;
  currency: string;
  reason: string;

  orderId: number;
  paymentId: number;
  invoiceId: number;
  originalInvoiceNumber: string;
  originalInvoiceDate: string;

  sellerLegalName: string | null;
  sellerTradeName: string | null;
  sellerGstin: string | null;
  sellerPan: string | null;
  sellerAddressLine1: string | null;
  sellerAddressLine2: string | null;
  sellerCity: string | null;
  sellerState: string | null;
  sellerStateCode: string | null;
  sellerPincode: string | null;

  buyerFullName: string | null;
  buyerBusinessName: string | null;
  buyerGstin: string | null;
  buyerEmail: string | null;
  buyerPhone: string | null;
  buyerAddressLine1: string | null;
  buyerAddressLine2: string | null;
  buyerCity: string | null;
  buyerState: string | null;
  buyerStateCode: string | null;
  buyerPincode: string | null;

  placeOfSupplyState: string | null;
  placeOfSupplyStateCode: string | null;

  grossAmount: string;
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  cessAmount: string;
  totalTax: string;
  totalAmount: string;

  items: CreditNoteItem[];
  createdAt: string;
  updatedAt: string;
}

/**
 * Register row — a safe subset of the frozen credit note served by
 * GET /api/credit-notes (STAFF/ADMIN only). No line items, no credentials,
 * and the values are the stored reversal — never recomputed.
 */
export interface CreditNoteRegisterItem {
  id: number;
  creditNoteNumber: string;
  financialYear: string;
  issuedAt: string;
  taxMode: InvoiceTaxMode;
  currency: string;
  reason: string;
  orderId: number;
  paymentId: number;
  invoiceId: number;
  originalInvoiceNumber: string;
  originalInvoiceDate: string;
  sellerLegalName: string | null;
  sellerGstin: string | null;
  buyerFullName: string | null;
  buyerEmail: string | null;
  taxableAmount: string;
  totalTax: string;
  totalAmount: string;
  createdAt: string;
}

/** Query params for the STAFF/ADMIN credit-note register. */
export interface CreditNoteRegisterQuery extends RegisterQueryBase {
  creditNoteNumber?: string;
  invoiceNumber?: string;
  orderId?: number;
  customerEmail?: string;
}

/** GET /api/credit-notes response (`data` + `meta`). */
export interface CreditNoteRegisterResponse {
  data: CreditNoteRegisterItem[];
  meta: RegisterMeta;
}