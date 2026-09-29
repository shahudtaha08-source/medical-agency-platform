/**
 * Types for the ADMIN-only supplier traceability / batch stock ledger.
 *
 * Mirrors the response of:
 *   GET /api/inventory/traceability                 the batch ledger
 *   GET /api/inventory/traceability/:id             one batch in full
 *   GET /api/inventory/traceability/:id/movements    that batch's movement trail
 *
 * Every quantity here is derived server-side from the stock movement ledger;
 * the frontend never computes or caches an authoritative stock figure.
 */

export type TraceabilityStockStatus =
  | "IN_STOCK"
  | "LOW_STOCK"
  | "SOLD_OUT"
  | "EXPIRED"
  | "EXPIRING_SOON";

export type MovementDirection = "IN" | "OUT";

export type MovementEvent =
  | "RECEIPT_POSTED"
  | "STOCK_IN"
  | "STOCK_OUT"
  | "SOLD_ONLINE"
  | "SOLD_OFFLINE"
  | "SALE_VOIDED"
  | "ORDER_CANCELLED"
  | "ADJUSTMENT"
  | "MOVEMENT";

export interface TraceabilityActorRef {
  userId: number | null;
  email: string | null;
  name: string | null;
}

export interface TraceabilityReceiptProvenance {
  receiptId: number;
  receiptNumber: string;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  uploadedAt: string;
  uploadedBy: TraceabilityActorRef;
  reviewedBy: (TraceabilityActorRef & { at: string | null }) | null;
  approvedBy: (TraceabilityActorRef & { at: string | null }) | null;
  inventoryPostedAt: string | null;
  billedSupplier: {
    id: number | null;
    name: string | null;
    gstin: string | null;
  };
  extractionProvider: string | null;
  lineQuantity: number | null;
  freeQuantity: number;
  lineTotal: number | null;
  purchaseRate: number | null;
  batchNumberOnBill: string | null;
  expiryDateOnBill: string | null;
}

export interface TraceabilityMedicine {
  id: number;
  name: string;
  company: string | null;
  packForm: string | null;
  packSize: string;
  ingredientName: string | null;
  strength: string | null;
  isDiscontinued: boolean;
}

export interface TraceabilitySupplier {
  id: number | null;
  name: string | null;
  gstin: string | null;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
}

export interface TraceabilityQuantities {
  /** Total units that entered stock, free goods included. */
  received: number;
  /** Paid portion of `received` (a breakdown, never added to it again). */
  paidQuantity: number;
  /** Free-goods portion of `received`. */
  freeQuantity: number;
  /** All units sold (online + counter). */
  sold: number;
  soldOnline: number;
  soldOffline: number;
  /** Non-sale INWARD quantities (manual stock-in, positive adjustments). */
  otherIn: number;
  /** Non-sale OUTWARD quantities (manual stock-out, negative adjustments). */
  otherOut: number;
  remaining: number;
  /** Non-zero only when the batch row and the movement trail disagree. */
  ledgerDrift: number;
}

/** One row of the batch ledger, and the body of the detail response. */
export interface TraceabilityBatch {
  id: number;
  batchNumber: string;
  expiryDate: string;
  daysToExpiry: number;
  stockStatus: TraceabilityStockStatus;
  minimumStockThreshold: number;
  purchasePrice: number | null;
  sellingPrice: number | null;
  receivedAt: string;
  medicine: TraceabilityMedicine;
  supplier: TraceabilitySupplier | null;
  quantities: TraceabilityQuantities;
  firstReceipt: TraceabilityReceiptProvenance | null;
  additionalReceiptCount: number;
  /** Present only on the detail response. */
  receipts?: TraceabilityReceiptProvenance[];
}

export interface TraceabilityMovement {
  id: number;
  at: string;
  source: string | null;
  event: MovementEvent;
  direction: MovementDirection;
  delta: number;
  magnitude: number;
  quantityBefore: number;
  quantityAfter: number;
  referenceNumber: string | null;
  referenceLabel: string | null;
  performedBy: string | null;
  notes: string | null;
}

export interface PaginatedTraceabilityBatches {
  data: TraceabilityBatch[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface PaginatedTraceabilityMovements {
  data: TraceabilityMovement[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface TraceabilityQueryParams {
  page?: number;
  pageSize?: number;
  search?: string;
  supplierId?: number;
  medicineId?: number;
  supplierGstin?: string;
  batchNumber?: string;
  invoiceNumber?: string;
  receivedFrom?: string;
  receivedTo?: string;
  status?: TraceabilityStockStatus;
  expiringWithinDays?: number;
}
