/**
 * Types for counter / offline sales (STAFF + ADMIN).
 *
 * Mirrors the response of:
 *   POST /api/offline-sales            record a sale
 *   GET  /api/offline-sales            list
 *   GET  /api/offline-sales/:id        one sale
 *   POST /api/offline-sales/:id/void   reverse a sale (ADMIN only)
 *
 * The client never sends batch allocation, stock levels or a reference number;
 * the server derives all of those from the shared inventory ledger.
 */

export type OfflineSaleStatus = "RECORDED" | "VOID";

export interface OfflineSaleCustomer {
  name: string | null;
  phone: string | null;
  email: string | null;
}

export interface OfflineSaleRecordedBy {
  userId: number;
  email: string;
  name: string | null;
}

export interface OfflineSaleItem {
  lineNumber: number;
  medicineId: number;
  medicineName: string;
  manufacturerName: string;
  packSize: string | null;
  /** The physical batch the units were drawn from. */
  inventoryBatchId: number;
  batchNumber: string | null;
  expiryDate: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  /** Audit trail: stock before -> after for this line. */
  quantityBefore: number | null;
  quantityAfter: number | null;
}

export interface OfflineSale {
  id: number;
  referenceNumber: string;
  status: OfflineSaleStatus;
  financialYear: string;
  customer: OfflineSaleCustomer;
  notes: string | null;
  totals: {
    subtotal: number;
    discountTotal: number;
    grandTotal: number;
  };
  recordedBy: OfflineSaleRecordedBy;
  createdAt: string;
  voidedAt: string | null;
  voidedByEmail: string | null;
  voidReason: string | null;
  items: OfflineSaleItem[];
  lineCount: number;
}

export interface VoidOfflineSaleResult {
  sale: OfflineSale;
  restored: number;
  batches: number;
}

export interface PaginatedOfflineSales {
  data: OfflineSale[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface OfflineSaleQueryParams {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: OfflineSaleStatus;
  from?: string;
  to?: string;
}

export interface CreateOfflineSaleItemInput {
  medicineId: number;
  quantity: number;
  unitPrice: number;
  /** Optional: sell from this exact batch. Omit for FEFO allocation. */
  inventoryBatchId?: number;
}

export interface CreateOfflineSaleInput {
  items: CreateOfflineSaleItemInput[];
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  discountTotal?: number;
  notes?: string;
}
