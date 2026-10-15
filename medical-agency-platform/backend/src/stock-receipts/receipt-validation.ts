import { ReceiptItemMatchStatus, type Prisma } from "@prisma/client";

/**
 * Stock receipt validation — PURE, DB-free (Phase 6, Phase 5).
 *
 * This is the gate between "OCR produced some text" and "a human is allowed to
 * ask the owner for approval". It is a pure function of the receipt header,
 * its lines and a small amount of caller-supplied context (the master-medicine
 * lookup results and the duplicate-invoice lookup), which makes every rule
 * exhaustively unit-testable without a database.
 *
 * ERROR   → blocks submission for approval. MUST be resolved.
 * WARNING → does not block, but is shown prominently to staff AND owner. Used
 *          for the genuinely ambiguous business rules (a duplicate invoice, a
 *          line total that does not multiply out, an expiry that is very
 *          close) so the system never silently refuses work the client needs
 *          to be able to do.
 *
 * NOTHING is auto-corrected here. A missing value stays an error; it is never
 * defaulted, guessed or filled in.
 */

export type ReceiptIssueSeverity = "ERROR" | "WARNING";

export type ReceiptIssue = {
  severity: ReceiptIssueSeverity;
  /** Machine-stable code, so the UI can react without string matching. */
  code: string;
  /** Human sentence shown verbatim to staff and to the owner. */
  message: string;
  /** 1-indexed line number, or null for a receipt-level issue. */
  lineNumber: number | null;
  /** The field the issue is about (for inline highlighting). */
  field: string | null;
};

/** The minimum a `StockReceiptItem` must expose to be validated. */
export type ValidatableItem = {
  lineNumber: number;
  medicineId: number | null;
  matchStatus: ReceiptItemMatchStatus;
  matchReason?: string | null;
  productName?: string | null;
  quantity?: number | null;
  freeQuantity?: number | null;
  batchNumber?: string | null;
  mfgDate?: Date | null;
  expiryDate?: Date | null;
  mrp?: Prisma.Decimal | number | string | null;
  purchaseRate?: Prisma.Decimal | number | string | null;
  sellingPrice?: Prisma.Decimal | number | string | null;
  lineTotal?: Prisma.Decimal | number | string | null;
  fieldConfidence?: unknown;
};

/** The minimum a `StockReceipt` must expose to be validated. */
export type ValidatableReceipt = {
  supplierId?: number | null;
  supplierName?: string | null;
  invoiceNumber?: string | null;
  invoiceDate?: Date | null;
  items: ValidatableItem[];
};

/** Context the caller must resolve before validation can run. */
export type ValidationContext = {
  /** Master-medicine ids referenced by the lines that no longer exist. */
  missingMedicineIds?: number[];
  /** Another (non-duplicate) receipt for the same supplier + invoice number. */
  duplicateInvoice?: { receiptId: number; receiptNumber: string; status: string } | null;
  /** Receipts that reused this exact document checksum. */
  duplicateDocumentReceipts?: { receiptId: number; receiptNumber: string }[];
  /** Medicines flagged `isDiscontinued` in the master catalog. */
  discontinuedMedicineIds?: number[];
  /** Per-line or per-field confidence reported by the OCR provider. */
  lowConfidenceFields?: { lineNumber: number | null; field: string; confidence: number }[];
  /** Today's date; injected so the rules are deterministic in tests. */
  now?: Date;
};

/** Fields whose extraction confidence must clear this bar to be trusted. */
export const LOW_CONFIDENCE_THRESHOLD = 0.7;

/** An expiry within this many days is surfaced as a warning, not an error. */
export const NEAR_EXPIRY_DAYS = 90;

function toNumber(value: Prisma.Decimal | number | string | null | undefined): number | null {
  if (value == null) return null;
  const n = typeof value === "number" ? value : Number(value.toString());
  return Number.isFinite(n) ? n : null;
}

function isBlank(value: string | null | undefined): boolean {
  return value == null || value.trim().length === 0;
}

function isPositiveInteger(value: number | null | undefined): boolean {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/** yyyy-mm-dd, from a @db.Date column (UTC midnight). */
function ymd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Validate one receipt line.
 *
 * Medicine existence and matching: a line is only valid when it points at
 * exactly ONE existing Master Medicine. This is what stops the workflow from
 * ever inventing a medicine — an unmatched or ambiguous line cannot pass.
 */
function validateItem(
  item: ValidatableItem,
  context: Required<Pick<ValidationContext, "now">> & ValidationContext,
  missingMedicineIds: Set<number>,
): ReceiptIssue[] {
  const issues: ReceiptIssue[] = [];
  const at = (code: string, message: string, field: string | null): ReceiptIssue => ({
    severity: "ERROR",
    code,
    message,
    lineNumber: item.lineNumber,
    field,
  });
  const warn = (code: string, message: string, field: string | null): ReceiptIssue => ({
    severity: "WARNING",
    code,
    message,
    lineNumber: item.lineNumber,
    field,
  });

  const label = item.productName?.trim() || `Line ${item.lineNumber}`;
  const prefix = `Line ${item.lineNumber} (${label}): `;

  // ---- Medicine must exist and be correctly matched ----
  // The match status is checked FIRST so an auto-matched line the matcher then
  // rejected reports the specific "still unmatched" reason, rather than the
  // less helpful "no medicine selected" that the same state also satisfies.
  if (item.matchStatus === ReceiptItemMatchStatus.UNMATCHED) {
    issues.push(
      at(
        "MEDICINE_UNMATCHED",
        `${prefix}this line is still unmatched. Pick a Master Medicine from the catalogue.`,
        "medicineId",
      ),
    );
  } else if (item.matchStatus === ReceiptItemMatchStatus.NEEDS_REVIEW) {
    issues.push(
      at(
        "MEDICINE_NEEDS_REVIEW",
        `${prefix}the match is ambiguous and must be confirmed by a human before approval.`,
        "medicineId",
      ),
    );
  } else if (item.medicineId == null) {
    issues.push(
      at(
        "MEDICINE_NOT_SELECTED",
        `${prefix}select the correct Master Medicine from the catalogue before submitting. ` +
          `A new medicine is never created automatically.`,
        "medicineId",
      ),
    );
  } else if (missingMedicineIds.has(item.medicineId)) {
    issues.push(
      at(
        "MEDICINE_NOT_FOUND",
        `${prefix}Master Medicine #${item.medicineId} no longer exists. Re-select the correct medicine.`,
        "medicineId",
      ),
    );
  }

  // ---- Quantity ----
  if (item.quantity == null) {
    issues.push(at("QUANTITY_MISSING", `${prefix}quantity is missing.`, "quantity"));
  } else if (!isPositiveInteger(item.quantity)) {
    issues.push(
      at("QUANTITY_NOT_POSITIVE", `${prefix}quantity must be a whole number greater than zero.`, "quantity"),
    );
  }
  if (item.freeQuantity != null && (!Number.isInteger(item.freeQuantity) || item.freeQuantity < 0)) {
    issues.push(
      at("FREE_QUANTITY_INVALID", `${prefix}free quantity must be zero or a positive whole number.`, "freeQuantity"),
    );
  }

  // ---- Batch number is required for physical stock traceability ----
  if (isBlank(item.batchNumber)) {
    issues.push(
      at("BATCH_MISSING", `${prefix}batch number is required — every inventory batch must be traceable.`, "batchNumber"),
    );
  }

  // ---- Expiry date ----
  if (!item.expiryDate) {
    issues.push(
      at("EXPIRY_MISSING", `${prefix}expiry date is required.`, "expiryDate"),
    );
  } else if (Number.isNaN(item.expiryDate.getTime())) {
    issues.push(
      at("EXPIRY_INVALID", `${prefix}expiry date is not a valid date.`, "expiryDate"),
    );
  } else {
    const today = ymd(context.now);
    if (ymd(item.expiryDate) < today) {
      issues.push(
        at(
          "EXPIRY_IN_PAST",
          `${prefix}expiry date ${ymd(item.expiryDate)} is in the past — expired stock must not be received.`,
          "expiryDate",
        ),
      );
    } else {
      const days = Math.floor(
        (item.expiryDate.getTime() - context.now.getTime()) / 86_400_000,
      );
      if (days <= NEAR_EXPIRY_DAYS) {
        issues.push(
          warn(
            "EXPIRY_NEAR",
            `${prefix}expires in ${days} day${days === 1 ? "" : "s"} (${ymd(item.expiryDate)}) — confirm this batch is acceptable.`,
            "expiryDate",
          ),
        );
      }
    }
  }

  // ---- Manufacturing date cannot be after expiry ----
  if (item.mfgDate && item.expiryDate && item.mfgDate.getTime() > item.expiryDate.getTime()) {
    issues.push(
      at(
        "MFG_AFTER_EXPIRY",
        `${prefix}manufacturing date ${ymd(item.mfgDate)} is after the expiry date ${ymd(item.expiryDate)}.`,
        "mfgDate",
      ),
    );
  }

  // ---- MRP ----
  const mrp = toNumber(item.mrp);
  if (mrp == null) {
    issues.push(at("MRP_MISSING", `${prefix}MRP is required.`, "mrp"));
  } else if (mrp <= 0) {
    issues.push(at("MRP_NOT_POSITIVE", `${prefix}MRP must be greater than zero.`, "mrp"));
  }

  // ---- Purchase rate ----
  const rate = toNumber(item.purchaseRate);
  if (rate == null) {
    issues.push(
      at("PURCHASE_RATE_MISSING", `${prefix}purchase rate is required to post batch value.`, "purchaseRate"),
    );
  } else if (rate <= 0) {
    issues.push(
      at("PURCHASE_RATE_NOT_POSITIVE", `${prefix}purchase rate must be greater than zero.`, "purchaseRate"),
    );
  } else if (mrp != null && mrp > 0 && rate > mrp) {
    // Physically impossible: you cannot buy above the printed retail price.
    issues.push(
      at(
        "PURCHASE_RATE_ABOVE_MRP",
        `${prefix}purchase rate ${rate} is higher than the MRP ${mrp} — check both values.`,
        "purchaseRate",
      ),
    );
  }

  // ---- Selling price ----
  // InventoryBatch.sellingPrice is NOT NULL: a new batch cannot be created
  // without one. A supplier bill only ever prints the supplier's own rates, so
  // the retail price for OUR shop is a business decision a human has to make.
  // It is therefore required as an explicit value, never defaulted to the MRP or
  // to the purchase rate behind the reviewer's back.
  const selling = toNumber(item.sellingPrice);
  if (selling == null) {
    issues.push(
      at(
        "SELLING_PRICE_MISSING",
        `${prefix}enter the price this batch will be sold at. A supplier bill does not carry your retail price, so this cannot be filled in automatically.`,
        "sellingPrice",
      ),
    );
  } else if (selling <= 0) {
    issues.push(
      at("SELLING_PRICE_NOT_POSITIVE", `${prefix}selling price must be greater than zero.`, "sellingPrice"),
    );
  }

  // ---- Line total (only checked when the bill printed one) ----
  const lineTotal = toNumber(item.lineTotal);
  if (lineTotal != null && isPositiveInteger(item.quantity) && rate != null && rate > 0) {
    const expected = rate * (item.quantity as number);
    // A tolerance of one currency unit absorbs printed rounding only.
    if (Math.abs(expected - lineTotal) > 1) {
      issues.push(
        warn(
          "LINE_TOTAL_MISMATCH",
          `${prefix}printed line total ${lineTotal.toFixed(2)} does not equal ${rate} × ${item.quantity} = ${expected.toFixed(2)}.`,
          "lineTotal",
        ),
      );
    }
  }

  // ---- Discontinued medicine ----
  if (item.medicineId != null && context.discontinuedMedicineIds?.includes(item.medicineId)) {
    issues.push(
      warn(
        "MEDICINE_DISCONTINUED",
        `${prefix}this Master Medicine is marked discontinued in the catalogue.`,
        "medicineId",
      ),
    );
  }

  // ---- Low extraction confidence ----
  for (const low of context.lowConfidenceFields ?? []) {
    if (low.lineNumber === item.lineNumber && low.confidence < LOW_CONFIDENCE_THRESHOLD) {
      issues.push(
        warn(
          "LOW_CONFIDENCE",
          `${prefix}the extracted ${low.field} was read with low confidence (${low.confidence.toFixed(2)}) — verify it against the bill.`,
          low.field,
        ),
      );
    }
  }

  return issues;
}

/**
 * Validate a whole receipt. Returns every ERROR and WARNING; `canSubmit` is
 * true only when there is not a single ERROR, which is exactly the rule the
 * submit endpoint enforces.
 */
export function validateStockReceipt(
  receipt: ValidatableReceipt,
  context: ValidationContext = {},
): { issues: ReceiptIssue[]; canSubmit: boolean; errorCount: number; warningCount: number } {
  const now = context.now ?? new Date();
  const issues: ReceiptIssue[] = [];
  const missingMedicineIds = new Set(context.missingMedicineIds ?? []);

  const at = (code: string, message: string, field: string | null): ReceiptIssue => ({
    severity: "ERROR",
    code,
    message,
    lineNumber: null,
    field,
  });
  const warn = (code: string, message: string, field: string | null): ReceiptIssue => ({
    severity: "WARNING",
    code,
    message,
    lineNumber: null,
    field,
  });

  // ---- Supplier must be resolved to a real Supplier record ----
  if (receipt.supplierId == null) {
    issues.push(
      at("SUPPLIER_MISSING", "Select the supplier for this bill before submitting.", "supplierId"),
    );
  }
  if (isBlank(receipt.supplierName) && receipt.supplierId == null) {
    issues.push(
      at("SUPPLIER_NAME_MISSING", "The supplier name could not be read — enter it manually.", "supplierName"),
    );
  }

  // ---- Invoice number is required (duplicate detection depends on it) ----
  if (isBlank(receipt.invoiceNumber)) {
    issues.push(
      at("INVOICE_NUMBER_MISSING", "Invoice number is required for traceability and duplicate detection.", "invoiceNumber"),
    );
  }
  if (!receipt.invoiceDate) {
    issues.push(at("INVOICE_DATE_MISSING", "Invoice date is required.", "invoiceDate"));
  } else if (Number.isNaN(receipt.invoiceDate.getTime())) {
    issues.push(at("INVOICE_DATE_INVALID", "Invoice date is not a valid date.", "invoiceDate"));
  }

  // ---- At least one line ----
  if (receipt.items.length === 0) {
    issues.push(
      at("NO_LINES", "This receipt has no lines. Add the medicines received on the bill.", null),
    );
  }

  // ---- Per-line rules ----
  for (const item of receipt.items) {
    issues.push(...validateItem(item, { ...context, now }, missingMedicineIds));
  }

  // ---- Duplicate receipt / duplicate document ----
  if (context.duplicateInvoice) {
    issues.push(
      warn(
        "DUPLICATE_INVOICE",
        `This supplier and invoice number already exist on receipt ` +
          `${context.duplicateInvoice.receiptNumber} (status ${context.duplicateInvoice.status}). ` +
          `Confirm this is genuinely a separate bill before approving.`,
        "invoiceNumber",
      ),
    );
  }
  for (const duplicate of context.duplicateDocumentReceipts ?? []) {
    issues.push(
      warn(
        "DUPLICATE_DOCUMENT",
        `This exact document was already uploaded as receipt ${duplicate.receiptNumber}.`,
        null,
      ),
    );
  }

  // ---- Low-confidence header fields ----
  for (const low of context.lowConfidenceFields ?? []) {
    if (low.lineNumber !== null) continue;
    if (low.confidence < LOW_CONFIDENCE_THRESHOLD) {
      issues.push(
        warn(
          "LOW_CONFIDENCE",
          `The extracted ${low.field} was read with low confidence (${low.confidence.toFixed(2)}) — verify it against the bill.`,
          low.field,
        ),
      );
    }
  }

  const errorCount = issues.filter((i) => i.severity === "ERROR").length;
  return {
    issues,
    canSubmit: errorCount === 0,
    errorCount,
    warningCount: issues.length - errorCount,
  };
}
