/**
 * Supplier bill (stock receipt) contracts — mirrors the backend DTOs and the
 * detail payload from `GET /api/stock-receipts/:id`.
 *
 * MONEY IS ALWAYS A STRING. Prisma `Decimal` serialises to a JSON string, so a
 * rate of 13.50 arrives as "13.5" and must never be parsed into a float for
 * display or re-sent as one. Drafts in the review screen hold raw strings and
 * are coerced once, at submit time, so a half-typed "13." is never mangled by a
 * `Number()` round-trip on every keystroke.
 */

export type ReceiptStatus =
  | "UPLOADED"
  | "PROCESSING"
  | "REVIEW_REQUIRED"
  | "PENDING_APPROVAL"
  | "APPROVED"
  | "REJECTED"
  | "FAILED";

export type ReceiptItemMatchStatus = "MATCHED" | "NEEDS_REVIEW" | "UNMATCHED";

export type ReceiptAuditAction =
  | "DOCUMENT_UPLOADED"
  | "EXTRACTION_STARTED"
  | "EXTRACTION_COMPLETED"
  | "EXTRACTION_FAILED"
  | "ITEM_CORRECTED"
  | "SUBMITTED_FOR_APPROVAL"
  | "APPROVED"
  | "REJECTED"
  | "INVENTORY_POSTED";

export type ReceiptIssueSeverity = "ERROR" | "WARNING";

/** One blocking problem or advisory note produced by the server's rules. */
export interface ReceiptIssue {
  severity: ReceiptIssueSeverity;
  code: string;
  message: string;
  /** Null for a header-level issue. */
  lineNumber: number | null;
  field: string | null;
}

export interface ReceiptValidation {
  canSubmit: boolean;
  errorCount: number;
  warningCount: number;
  issues: ReceiptIssue[];
}

export interface ReceiptAuditEntry {
  id: number;
  action: ReceiptAuditAction;
  actorUserId: number | null;
  actorEmail: string | null;
  actorRole: string | null;
  note: string | null;
  payload: unknown;
  createdAt: string;
}

export interface ReceiptDocument {
  id: number;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey?: string;
  checksumSha256?: string;
}

/** Per-field extraction confidence, e.g. `{ quantity: 0.62, batchNumber: 0.95 }`. */
export type FieldConfidence = Record<string, number>;

export interface ReceiptItem {
  id: number;
  lineNumber: number;
  medicineId: number | null;
  matchStatus: ReceiptItemMatchStatus;
  matchReason: string | null;
  matchTier: number | null;
  productName: string | null;
  quantity: number | null;
  freeQuantity: number | null;
  batchNumber: string | null;
  mfgDate: string | null;
  expiryDate: string | null;
  mrp: string | null;
  purchaseRate: string | null;
  sellingPrice: string | null;
  discountPercent: string | null;
  taxRate: string | null;
  taxAmount: string | null;
  lineTotal: string | null;
  isManual: boolean;
  fieldConfidence: FieldConfidence | null;
  inventoryBatchId: number | null;
  quantityBefore: number | null;
  quantityAfter: number | null;
  /**
   * The immutable machine output. The review screen shows it beside the
   * reviewed value and never writes it: correcting a line must not erase the
   * evidence of what the OCR actually claimed.
   */
  extractedProductName: string | null;
  extractedQuantity: string | number | null;
  extractedBatchNumber: string | null;
  extractedMfgDate: string | null;
  extractedExpiryDate: string | null;
  extractedMrp: string | null;
  extractedPurchaseRate: string | null;
  extractedLineTotal: string | null;
  extractedRawLine: string | null;
}

export interface ReceiptSupplier {
  id: number;
  name: string;
  gstin: string | null;
}

export interface StockReceipt {
  id: number;
  receiptNumber: string;
  financialYear: string;
  status: ReceiptStatus;
  documentId: number | null;
  duplicateKey: string | null;
  supplierId: number | null;
  supplierName: string | null;
  supplierGstin: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  subtotal: string | null;
  taxTotal: string | null;
  grandTotal: string | null;
  extractionProvider: string | null;
  extractionConfidence: string | null;
  extractionError: string | null;
  uploadedById: number | null;
  uploadedByEmail: string | null;
  reviewedById: number | null;
  reviewedByEmail: string | null;
  reviewedAt: string | null;
  submittedAt: string | null;
  decidedById: number | null;
  decidedByEmail: string | null;
  decidedAt: string | null;
  inventoryPostedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy?: { id: number; email: string } | null;
}

/** One row of the list view. */
export interface StockReceiptListItem extends StockReceipt {
  supplier: ReceiptSupplier | null;
  document: Pick<ReceiptDocument, "id" | "originalName" | "mimeType" | "sizeBytes"> | null;
  _count: { items: number };
}

/** The full review-screen payload. */
export interface StockReceiptDetail extends StockReceipt {
  supplier: ReceiptSupplier | null;
  document: ReceiptDocument | null;
  items: ReceiptItem[];
  auditLog: ReceiptAuditEntry[];
  extraction: {
    provider: string | null;
    confidence: string | null;
    error: string | null;
  };
  validation: ReceiptValidation;
  /** Null when there is no document; false means the bytes no longer match. */
  documentIntegrity: boolean | null;
}

export interface PaginatedStockReceipts {
  data: StockReceiptListItem[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface StockReceiptQuery {
  page?: number;
  pageSize?: number;
  /** Comma-separated statuses, e.g. `REVIEW_REQUIRED,PENDING_APPROVAL`. */
  status?: string;
  supplierId?: number;
  search?: string;
}

/** A line as sent back to `PUT /stock-receipts/:id`. */
export interface ReceiptItemInput {
  lineNumber: number;
  medicineId?: number;
  productName?: string;
  quantity?: number;
  freeQuantity?: number;
  batchNumber?: string;
  mfgDate?: string;
  expiryDate?: string;
  mrp?: number;
  purchaseRate?: number;
  sellingPrice?: number;
  discountPercent?: number;
  taxRate?: number;
  taxAmount?: number;
  lineTotal?: number;
}

export interface UpdateReceiptInput {
  supplierId?: number;
  supplierName?: string;
  supplierGstin?: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  subtotal?: number;
  taxTotal?: number;
  grandTotal?: number;
  items?: ReceiptItemInput[];
}

export interface CreateManualReceiptInput {
  supplierId: number;
  supplierName?: string;
  supplierGstin?: string;
  invoiceNumber: string;
  invoiceDate: string;
  subtotal?: number;
  taxTotal?: number;
  grandTotal?: number;
  items: ReceiptItemInput[];
}

/** A shortlist returned by the server's match engine for one line. */
export interface LineMedicineSuggestion {
  medicineId: number;
  name: string;
  manufacturerName: string;
}

export interface LineMedicineSearch {
  lineNumber: number;
  extractedProductName: string | null;
  currentMedicineId: number | null;
  currentMatchStatus: ReceiptItemMatchStatus;
  suggested: LineMedicineSuggestion[];
  results: {
    medicineId: number;
    name: string;
    manufacturerName: string;
    packSizeRaw: string;
    mrp: string | null;
  }[];
}

/** The approve response: what was actually posted, per line. */
export interface ApproveStockReceiptResult {
  id: number;
  status: ReceiptStatus;
  posted: {
    lineNumber: number;
    inventoryBatchId: number;
    quantityBefore: number;
    quantityAfter: number;
    created: boolean;
  }[];
}
