import type { RegisterMeta, RegisterQueryBase } from "./register";

/**
 * GST Invoice (Phase 5.7 — Immutable GST Invoice Foundation).
 *
 * A frozen, computed GST invoice for an order, created by the backend
 * InvoiceService (internal-only) and read back exactly as stored. Every tax
 * figure was produced by the pure GST engine at creation time; nothing is
 * recalculated on read. Monetary fields are fixed 2-decimal strings and
 * nullable fields may be null — client data is still pending.
 */

export type InvoiceTaxMode = "INCLUSIVE" | "EXCLUSIVE";
export type InvoiceItemTaxability = "TAXABLE" | "PENDING" | "EXEMPT" | "NIL_RATED" | "NON_TAXABLE";

export interface InvoiceItem {
  id: number;
  invoiceId: number;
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
}

export interface Invoice {
  id: number;
  orderId: number;
  invoiceNumber: string;
  financialYear: string;
  invoiceDate: string;
  taxMode: InvoiceTaxMode;
  currency: string;
  paymentId: number | null;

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

  items: InvoiceItem[];
  createdAt: string;
  updatedAt: string;
}

/**
 * Register row — a safe subset of the frozen invoice served by
 * GET /api/invoices (STAFF/ADMIN only). No line items, no credentials, and
 * nothing is ever recomputed client-side from live profiles.
 */
export interface InvoiceRegisterItem {
  id: number;
  invoiceNumber: string;
  financialYear: string;
  invoiceDate: string;
  taxMode: InvoiceTaxMode;
  currency: string;
  orderId: number;
  paymentId: number | null;
  sellerLegalName: string | null;
  sellerGstin: string | null;
  buyerFullName: string | null;
  buyerEmail: string | null;
  taxableAmount: string;
  totalTax: string;
  totalAmount: string;
  createdAt: string;
}

/** Query params for the STAFF/ADMIN invoice register. */
export interface InvoiceRegisterQuery extends RegisterQueryBase {
  invoiceNumber?: string;
  orderId?: number;
  customerEmail?: string;
}

/** GET /api/invoices response (`data` + `meta`). */
export interface InvoiceRegisterResponse {
  data: InvoiceRegisterItem[];
  meta: RegisterMeta;
}