/**
 * Bill OCR — the extraction CONTRACT (Phase 6, Phase 2).
 *
 * WHY AN ABSTRACTION: no OCR engine is installed in this project and adding a
 * heavyweight WASM/native OCR dependency (plus the infrastructure to serve it)
 * is explicitly out of scope for this phase. The requirement is that OCR
 * "should be designed so it can be moved to a background/queue architecture if
 * necessary" and that expensive external infrastructure is not introduced
 * without checking the existing project first.
 *
 * So the workflow is written against this small interface only. Swapping in
 * Google Vision / AWS Textract / Azure Document Intelligence / a self-hosted
 * engine later is a matter of implementing `BillOcrProvider` and setting
 * BILL_OCR_PROVIDER — no service, controller, DTO or database change.
 *
 * THE INVARIANT (never broken, enforced by the caller, not by a provider):
 *   An extraction result is UNTRUSTED INPUT. It is stored in the dedicated
 *   `extracted*` columns of stock_receipt_items and is NEVER posted to live
 *   inventory. Every extracted value must pass through the human review screen
 *   and an owner approval before stock changes.
 */

/** Provider identifiers. `TEXT` is the zero-dependency default. */
export type BillOcrProviderId = "TEXT" | "HTTP_OCR" | "MANUAL";

/** Field-level extraction certainty, 0..1. */
export type FieldConfidence = Record<string, number>;

/**
 * One machine-extracted medicine line. Every field is nullable/optional —
 * a real extraction regularly cannot read a batch number or an expiry.
 * `rawLine` keeps the exact source text so a reviewer can see what the
 * machine actually saw.
 */
export type ExtractedBillLine = {
  rawLine: string;
  productName?: string | null;
  quantity?: number | null;
  freeQuantity?: number | null;
  batchNumber?: string | null;
  mfgDate?: string | null;
  expiryDate?: string | null;
  mrp?: number | null;
  purchaseRate?: number | null;
  sellingPrice?: number | null;
  discountPercent?: number | null;
  taxRate?: number | null;
  taxAmount?: number | null;
  lineTotal?: number | null;
  confidence?: FieldConfidence | null;
};

/** Machine-extracted receipt header values (all optional by definition). */
export type ExtractedBillHeader = {
  supplierName?: string | null;
  supplierGstin?: string | null;
  invoiceNumber?: string | null;
  invoiceDate?: string | null;
  supplierAddress?: string | null;
};

/** The full machine output for one bill. */
export type BillExtraction = {
  header: ExtractedBillHeader;
  lines: ExtractedBillLine[];
  /** Verbatim text the parser worked from (kept for the reviewer to compare). */
  rawText: string;
  subtotal?: number | null;
  taxTotal?: number | null;
  grandTotal?: number | null;
  /**
   * Mean per-line confidence, 0..1, or null when the provider does not report
   * confidence. Null NEVER means "certain" — it means "unknown", and unknown
   * always keeps the receipt in REVIEW_REQUIRED.
   */
  confidence?: number | null;
  /** Provider-specific detail retained for the audit trail. */
  meta?: Record<string, unknown> | null;
};

/** The input a provider receives. */
export type BillDocumentInput = {
  buffer: Buffer;
  mimeType: string;
  originalName: string;
};

/**
 * A bill extraction provider.
 *
 * Implementations MUST NOT throw for "unreadable content" — they return
 * whatever they could read so the reviewer always sees partial data. They
 * SHOULD throw only for infrastructure failures (network down, bad
 * credentials), which the caller records as EXTRACTION_FAILED.
 */
export interface BillOcrProvider {
  readonly id: BillOcrProviderId;
  /** Cheap, side-effect-free capability test (no network round trip). */
  supports(input: BillDocumentInput): boolean;
  extract(input: BillDocumentInput): Promise<BillExtraction>;
}

/**
 * Thrown by a provider when extraction could not produce usable output.
 * The caller records it as a FAILED receipt — never as an approved one.
 */
export class BillExtractionError extends Error {
  constructor(
    message: string,
    readonly provider: BillOcrProviderId,
  ) {
    super(message);
    this.name = "BillExtractionError";
  }
}
