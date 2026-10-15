import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import {
  MovementSource,
  MovementType,
  Prisma,
  ReceiptAuditAction,
  ReceiptItemMatchStatus,
  ReceiptStatus,
  Role,
  type StockReceiptItem,
} from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";
import { BillOcrService } from "./bill-ocr.service";
import { BillExtractionError, type BillExtraction } from "./bill-ocr.types";
import { ReceiptDocumentService } from "./receipt-document.service";
import {
  BILL_LINE_CANDIDATE_LIMIT,
  MASTER_CANDIDATE_SELECT,
  candidateFiltersFor,
  candidatesFromRows,
  matchBillLine,
} from "./receipt-medicine-matcher";
import { normalizeDate } from "./bill-text-parser";
import { duplicateKeyFor, financialYearFor, formatReceiptNumber } from "./receipt-numbering";
import {
  isAllowedReceiptTransition,
  isEditableStatus,
} from "./receipt-status-workflow";
import { validateStockReceipt, type ReceiptIssue } from "./receipt-validation";
import {
  CreateManualReceiptDto,
  QueryStockReceiptsDto,
  UpdateReceiptDto,
  UpsertReceiptItemDto,
} from "./dto/stock-receipts.dto";

/**
 * Stock receipts -- the supplier bill workflow (Phase 6).
 *
 * THE LIFECYCLE, and the one rule that matters:
 *
 *   upload ──▶ UPLOADED ──▶ PROCESSING ──▶ REVIEW_REQUIRED ──▶ PENDING_APPROVAL
 *                          │                    ▲                       │
 *                          ▼                    │                ┌──────┴──────┐
 *                        FAILED ──(retry)────────┘                ▼             ▼
 *                                                               APPROVED     REJECTED
 *                                                          (inventory posted)
 *
 * INVENTORY IS WRITTEN IN EXACTLY ONE PLACE: `approve()`, inside a single
 * database transaction, and only when the receipt is in PENDING_APPROVAL, which
 * itself is only reachable from REVIEW_REQUIRED, which is only reachable after
 * a human has worked on the data. There is no other `inventoryBatch.create`,
 * `inventoryBatch.update` or `stockMovement.create` anywhere in this module, and
 * no endpoint that can jump a receipt to APPROVED. That is enforced
 * structurally (the status matrix in receipt-status-workflow.ts) rather than by
 * convention, and it is what the receipt-status-workflow tests assert.
 *
 * EXTRACTED vs REVIEWED: every bill value is stored twice -- `extracted*`
 * (immutable machine output, shown to the reviewer for comparison) and the
 * plain column (the human-corrected value the approval path reads). The
 * approval transaction reads ONLY the reviewed columns.
 *
 * TRANSACTIONS: extraction deliberately runs OUTSIDE any transaction. The
 * receipt is committed as PROCESSING first, then OCR runs, then the result is
 * written. A slow or failing OCR engine therefore holds no row locks and cannot
 * roll back or block business data, and a failure leaves a retryable FAILED
 * receipt with an audit entry rather than a half-written record.
 */

/** The include set used for the detail view of a receipt. */
const RECEIPT_DETAIL_INCLUDE = {
  supplier: true,
  document: true,
  items: { orderBy: { lineNumber: "asc" } },
  auditLog: { orderBy: { createdAt: "asc" } },
} satisfies Prisma.StockReceiptInclude;

type Tx = Prisma.TransactionClient;

/** An actor, reduced to exactly the fields the audit trail freezes. */
type Actor = { id: number; email: string; role: Role };

/** Guard: only an ADMIN (the owner) may perform this action. */
function assertOwner(actor: Actor): void {
  if (actor.role !== Role.ADMIN) {
    throw new ForbiddenException(
      "Only the owner (ADMIN) can approve or reject a stock receipt",
    );
  }
}

@Injectable()
export class StockReceiptsService {
  private readonly logger = new Logger(StockReceiptsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ocr: BillOcrService,
    private readonly documents: ReceiptDocumentService,
  ) {}

  // ---------------------------------------------------------------------
  // Receipt number allocation
  // ---------------------------------------------------------------------

  /**
   * Allocate the next SR/{FY}/{seq:06d} number from a DB-backed counter.
   *
   * An atomic upsert under the UNIQUE financial_year key, mirroring the proven
   * invoice sequence: two receipts uploaded at the same instant cannot mint the
   * same number, and the counter is never derived from MAX+1 or a timestamp.
   *
   * @param when the date that decides the financial year. This is the invoice
   *   date when known, otherwise today -- never a client-supplied financial
   *   year.
   */
  private async allocateReceiptNumber(tx: Tx, when: Date): Promise<{
    receiptNumber: string;
    financialYear: string;
  }> {
    const financialYear = financialYearFor(when);
    const { lastSequence } = await tx.stockReceiptSequence.upsert({
      where: { financialYear },
      create: { financialYear, lastSequence: 1 },
      update: { lastSequence: { increment: 1 } },
      select: { lastSequence: true },
    });
    return { receiptNumber: formatReceiptNumber(financialYear, lastSequence), financialYear };
  }

  // ---------------------------------------------------------------------
  // Audit trail
  // ---------------------------------------------------------------------

  /**
   * Append one immutable audit row. Never updated, never deleted.
   *
   * Actor details are FROZEN onto the row (email and role as text) rather than
   * only referenced by id, so the chain of custody still reads correctly after a
   * user is deactivated or their email changes.
   */
  private async audit(
    tx: Tx,
    receiptId: number,
    actor: Actor,
    action: ReceiptAuditAction,
    note?: string,
    payload?: Prisma.InputJsonValue,
  ): Promise<void> {
    await tx.stockReceiptAudit.create({
      data: {
        receiptId,
        action,
        actorUserId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        note: note ?? null,
        payload: payload ?? undefined,
      },
    });
  }

  // ---------------------------------------------------------------------
  // Create
  // ---------------------------------------------------------------------

  /**
   * Upload a supplier bill.
   *
   * The document bytes are written to private storage first, then the receipt is
   * committed as UPLOADED, and only then is extraction attempted. Extraction is
   * never allowed to fail this call: an unreadable bill produces a FAILED
   * receipt with a human-readable reason and a retry endpoint, not a 500 and a
   * lost upload. The caller always gets a receipt id back.
   */
  async createFromUpload(
    file: { buffer: Buffer; mimetype: string; originalname: string },
    actor: Actor,
  ) {
    const stored = await this.documents.store(file);

    let receipt: { id: number };
    try {
      receipt = await this.prisma.$transaction(async (tx) => {
        const { receiptNumber, financialYear } = await this.allocateReceiptNumber(tx, new Date());
        const document = await tx.uploadedDocument.create({
          data: {
            ...stored,
            uploadedById: actor.id,
          },
        });
        const created = await tx.stockReceipt.create({
          data: {
            receiptNumber,
            financialYear,
            status: ReceiptStatus.UPLOADED,
            documentId: document.id,
            uploadedById: actor.id,
            uploadedByEmail: actor.email,
          },
        });
        await this.audit(tx, created.id, actor, ReceiptAuditAction.DOCUMENT_UPLOADED, undefined, {
          originalName: stored.originalName,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
          checksumSha256: stored.checksumSha256,
        });
        return created;
      });
    } catch (error) {
      // The bytes are on disk but no row references them, so nothing can ever
      // read or clean them up. Delete the orphan before rethrowing, otherwise a
      // steady stream of failed uploads slowly fills the disk with bill copies
      // that no row accounts for.
      await this.documents.remove(stored.storageKey).catch((cleanupError: unknown) => {
        // Deliberately not fatal: the original failure is what the caller needs
        // to see. The orphan is logged so it can be swept manually.
        this.logger.error(
          `Orphaned document ${stored.storageKey} could not be removed after a failed upload`,
          cleanupError instanceof Error ? cleanupError.stack : String(cleanupError),
        );
      });
      throw error;
    }

    // Outside the transaction on purpose: see the class comment.
    const outcome = await this.runExtraction(receipt.id, actor);
    return this.findOne(outcome.id, actor);
  }

  /**
   * Create a receipt with no document at all, typed in by hand.
   *
   * Goes straight to REVIEW_REQUIRED: there is nothing to extract, and the data
   * still has to be reviewed and approved through exactly the same path.
   */
  async createManual(dto: CreateManualReceiptDto, actor: Actor) {
    const invoiceDate = new Date(dto.invoiceDate);

    const receipt = await this.prisma.$transaction(async (tx) => {
      const { receiptNumber, financialYear } = await this.allocateReceiptNumber(tx, invoiceDate);
      await this.assertSupplierExists(tx, dto.supplierId);

      const created = await tx.stockReceipt.create({
        data: {
          receiptNumber,
          financialYear,
          status: ReceiptStatus.REVIEW_REQUIRED,
          supplierId: dto.supplierId,
          supplierName: dto.supplierName ?? null,
          supplierGstin: dto.supplierGstin ?? null,
          invoiceNumber: dto.invoiceNumber,
          invoiceDate,
          subtotal: dto.subtotal ?? null,
          taxTotal: dto.taxTotal ?? null,
          grandTotal: dto.grandTotal ?? null,
          extractionProvider: "MANUAL",
          duplicateKey: duplicateKeyFor(dto.supplierId, dto.invoiceNumber),
          uploadedById: actor.id,
          uploadedByEmail: actor.email,
        },
      });

      // The UNIQUE duplicateKey on stock_receipts turns a second bill with the
      // same supplier + invoice number into a database-level conflict rather
      // than a racy application pre-check. That is a hard stop on creation,
      // which is correct: unlike a review-time warning, a duplicate at creation
      // time means the number was entered by mistake.
      if (dto.items.length > 0) {
        await tx.stockReceiptItem.createMany({
          data: this.buildItemRows(dto.items, created.id),
        });
      }

      await this.audit(tx, created.id, actor, ReceiptAuditAction.DOCUMENT_UPLOADED, undefined, {
        manual: true,
        lineCount: dto.items.length,
      });
      return created;
    });

    return this.findOne(receipt.id, actor);
  }

  // ---------------------------------------------------------------------
  // Extraction (OCR seam)
  // ---------------------------------------------------------------------

  /**
   * Run extraction for a receipt, outside any transaction.
   *
   * Idempotent and retryable: a FAILED receipt can be sent back through here,
   * which is what makes a temporarily unreachable OCR gateway a non-event. Any
   * failure is recorded as FAILED with the reason -- it is never downgraded to a
   * partially-populated "success", and it is never approved.
   */
  async runExtraction(receiptId: number, actor: Actor): Promise<{ id: number }> {
    const receipt = await this.prisma.stockReceipt.findUnique({
      where: { id: receiptId },
      include: { document: true },
    });
    if (!receipt) throw new NotFoundException(`Stock receipt ${receiptId} not found`);

    if (!receipt.document) {
      throw new BadRequestException(
        "This receipt has no uploaded document. Use the manual create or review endpoints.",
      );
    }
    // Re-extraction REPLACES the whole line set, so it is only safe while a
    // reviewer is still the only person looking at the receipt. Once the receipt
    // is submitted it is frozen evidence of what was approved, and once it is
    // approved it is posted history. Both are refused here.
    if (
      receipt.status === ReceiptStatus.APPROVED ||
      receipt.status === ReceiptStatus.PENDING_APPROVAL
    ) {
      throw new ConflictException(
        `A receipt that is ${receipt.status} can never be re-extracted: its lines are frozen`,
      );
    }

    await this.prisma.stockReceipt.update({
      where: { id: receiptId },
      data: { status: ReceiptStatus.PROCESSING, extractionError: null },
    });
    await this.prisma.stockReceiptAudit.create({
      data: {
        receiptId,
        action: ReceiptAuditAction.EXTRACTION_STARTED,
        actorUserId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        note: `provider=${this.ocr.providerId}`,
      },
    });

    let extraction: BillExtraction;
    try {
      const buffer = await this.documents.readFor(receipt.document);
      extraction = await this.ocr.extract({
        buffer,
        mimeType: receipt.document.mimeType,
        originalName: receipt.document.originalName,
      });
    } catch (error) {
      const reason =
        error instanceof BillExtractionError
          ? error.message
          : `Unexpected extraction failure: ${(error as Error).message}`;
      this.logger.warn(`Extraction failed for receipt ${receiptId}: ${reason}`);
      await this.prisma.stockReceipt.update({
        where: { id: receiptId },
        data: { status: ReceiptStatus.FAILED, extractionError: reason },
      });
      await this.prisma.stockReceiptAudit.create({
        data: {
          receiptId,
          action: ReceiptAuditAction.EXTRACTION_FAILED,
          actorUserId: actor.id,
          actorEmail: actor.email,
          actorRole: actor.role,
          note: reason,
        },
      });
      return { id: receiptId };
    }

    await this.applyExtraction(receiptId, extraction, actor);
    return { id: receiptId };
  }

  /**
   * Persist an extraction result and auto-match every line.
   *
   * The receipt always lands in REVIEW_REQUIRED on success, even when every
   * line matched perfectly and the confidence is high. Automatic confidence is
   * not authorisation: a human still has to look at the bill and the owner still
   * has to approve before stock moves.
   */
  private async applyExtraction(
    receiptId: number,
    extraction: BillExtraction,
    actor: Actor,
  ): Promise<void> {
    const parsedHeaderDate = extraction.header.invoiceDate
      ? normalizeDate(extraction.header.invoiceDate)
      : null;

    const lines = extraction.lines;
    const matches = await Promise.all(
      lines.map((line) => this.matchExtractedLine(line.productName ?? null)),
    );

    await this.prisma.$transaction(async (tx) => {
      // Replace the previous line set: a retry re-reads the same document, and
      // stale lines from a failed attempt must not survive into review.
      await tx.stockReceiptItem.deleteMany({ where: { receiptId } });

      const created = [];
      let lineNumber = 0;
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const match = matches[i];
        lineNumber += 1;
        created.push({
          receiptId,
          lineNumber,
          // ---- immutable machine output ----
          extractedProductName: line.productName ?? null,
          extractedQuantity: line.quantity ?? null,
          extractedFreeQuantity: line.freeQuantity ?? null,
          extractedBatchNumber: line.batchNumber ?? null,
          extractedMfgDate: line.mfgDate ?? null,
          extractedExpiryDate: line.expiryDate ?? null,
          extractedMrp: line.mrp ?? null,
          extractedPurchaseRate: line.purchaseRate ?? null,
          extractedSellingPrice: line.sellingPrice ?? null,
          extractedDiscount: line.discountPercent ?? null,
          extractedTaxRate: line.taxRate ?? null,
          extractedTaxAmount: line.taxAmount ?? null,
          extractedLineTotal: line.lineTotal ?? null,
          extractedRawLine: line.rawLine ?? null,
          fieldConfidence: (line.confidence ?? undefined) as Prisma.InputJsonValue | undefined,
          // ---- reviewed columns start as a copy of the machine output ----
          // A pre-fill, NOT an approval: the reviewer still confirms each value,
          // and anything the parser could not read stays null.
          productName: line.productName ?? null,
          quantity: line.quantity ?? null,
          freeQuantity: line.freeQuantity ?? null,
          batchNumber: line.batchNumber ?? null,
          mfgDate: line.mfgDate ? new Date(line.mfgDate) : null,
          expiryDate: line.expiryDate ? new Date(line.expiryDate) : null,
          mrp: line.mrp ?? null,
          purchaseRate: line.purchaseRate ?? null,
          sellingPrice: line.sellingPrice ?? null,
          discountPercent: line.discountPercent ?? null,
          taxRate: line.taxRate ?? null,
          taxAmount: line.taxAmount ?? null,
          lineTotal: line.lineTotal ?? null,
          medicineId: match.medicineId,
          matchStatus: match.matchStatus,
          matchReason: match.reason,
          matchTier: match.tier > 0 ? match.tier : null,
        });
      }
      if (created.length > 0) {
        await tx.stockReceiptItem.createMany({ data: created });
      }

      await tx.stockReceipt.update({
        where: { id: receiptId },
        data: {
          status: ReceiptStatus.REVIEW_REQUIRED,
          supplierNameExtracted: extraction.header.supplierName ?? null,
          supplierGstinExtracted: extraction.header.supplierGstin ?? null,
          invoiceNumberExtracted: extraction.header.invoiceNumber ?? null,
          invoiceDateExtracted: extraction.header.invoiceDate ?? null,
          // A supplier GSTIN is a far stronger identity than a fuzzy name, so
          // use it to resolve the Supplier automatically when it is unique.
          ...(await this.resolveSupplierPatch(tx, extraction, actor)),
          extractionProvider: this.ocr.providerId,
          extractionText: extraction.rawText,
          extractionRaw: extraction as unknown as Prisma.InputJsonValue,
          extractionConfidence: extraction.confidence ?? null,
          extractionError: null,
          subtotal: extraction.subtotal ?? null,
          taxTotal: extraction.taxTotal ?? null,
          grandTotal: extraction.grandTotal ?? null,
        },
      });

      await this.audit(
        tx,
        receiptId,
        actor,
        ReceiptAuditAction.EXTRACTION_COMPLETED,
        `${created.length} line(s) extracted by ${this.ocr.providerId}`,
        {
          provider: this.ocr.providerId,
          lineCount: created.length,
          confidence: extraction.confidence ?? null,
          matched: matches.filter((m) => m.matchStatus === ReceiptItemMatchStatus.MATCHED).length,
          needsReview: matches.filter((m) => m.matchStatus === ReceiptItemMatchStatus.NEEDS_REVIEW)
            .length,
          unmatched: matches.filter((m) => m.matchStatus === ReceiptItemMatchStatus.UNMATCHED)
            .length,
          invoiceDateNormalized: parsedHeaderDate?.iso ?? null,
        },
      );
    });
  }

  /**
   * Look up candidates for one extracted product name and match them with the
   * shared engine. A read-only, bounded query.
   */
  private async matchExtractedLine(productName: string | null) {
    const filters = candidateFiltersFor(productName);
    if (filters.length === 0) {
      return {
        matchStatus: ReceiptItemMatchStatus.UNMATCHED,
        medicineId: null,
        reason: "No usable product name was extracted for this line",
        tier: 0,
      };
    }
    const rows = await this.prisma.medicine.findMany({
      where: { OR: filters },
      select: MASTER_CANDIDATE_SELECT,
      take: BILL_LINE_CANDIDATE_LIMIT,
      orderBy: { id: "asc" },
    });
    return matchBillLine({ lineNumber: 0, productName }, candidatesFromRows(rows));
  }

  /**
   * Try to resolve the receipt's Supplier from the extracted GSTIN (exact) and
   * only failing that the extracted name. Never creates a Supplier.
   */
  private async resolveSupplierPatch(
    tx: Tx,
    extraction: BillExtraction,
    _actor: Actor,
  ): Promise<Prisma.StockReceiptUpdateInput> {
    const gstin = extraction.header.supplierGstin?.trim();
    if (gstin) {
      const byGstin = await tx.supplier.findFirst({
        where: { gstin: gstin.toUpperCase() },
        select: { id: true, name: true, gstin: true },
      });
      if (byGstin) {
        return {
          supplier: { connect: { id: byGstin.id } },
          supplierName: byGstin.name,
          supplierGstin: byGstin.gstin,
        };
      }
    }

    const name = extraction.header.supplierName?.trim();
    if (name) {
      // Only an EXACT (case-insensitive) name match is auto-applied. A fuzzy
      // name match could attach the bill to the wrong supplier, which would
      // misstate who was paid -- so anything less than exact is left for staff.
      const byName = await tx.supplier.findFirst({
        where: { name: { equals: name, mode: Prisma.QueryMode.insensitive } },
        select: { id: true, name: true, gstin: true },
      });
      if (byName) {
        return { supplier: { connect: { id: byName.id } }, supplierName: byName.name };
      }
    }

    // Supplier stays unresolved; the review screen must select one.
    return {};
  }

  // ---------------------------------------------------------------------
  // Reads
  // ---------------------------------------------------------------------

  async findAll(query: QueryStockReceiptsDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;

    const statuses = query.status
      ? (query.status
          .split(",")
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean) as ReceiptStatus[])
      : [];

    // Guard against an unknown status string turning into a Prisma error.
    const validStatuses = statuses.filter((s) => Object.values(ReceiptStatus).includes(s));

    const where: Prisma.StockReceiptWhereInput = {
      ...(validStatuses.length > 0 && { status: { in: validStatuses } }),
      ...(query.supplierId && { supplierId: query.supplierId }),
      ...(query.search && {
        OR: [
          { receiptNumber: { contains: query.search, mode: Prisma.QueryMode.insensitive } },
          { invoiceNumber: { contains: query.search, mode: Prisma.QueryMode.insensitive } },
        ],
      }),
    };

    const [data, total] = await Promise.all([
      this.prisma.stockReceipt.findMany({
        where,
        include: {
          supplier: true,
          document: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true } },
          _count: { select: { items: true } },
        },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.stockReceipt.count({ where }),
    ]);

    return {
      data,
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  /**
   * The full review screen payload: header, both extracted and reviewed values,
   * the whole audit chain, and the live validation verdict.
   */
  async findOne(id: number, actor: Actor) {
    const receipt = await this.prisma.stockReceipt.findUnique({
      where: { id },
      include: RECEIPT_DETAIL_INCLUDE,
    });
    if (!receipt) throw new NotFoundException(`Stock receipt ${id} not found`);

    const validation = await this.validateReceipt(receipt, actor);
    return {
      ...receipt,
      extraction: {
        provider: receipt.extractionProvider,
        confidence: receipt.extractionConfidence
          ? receipt.extractionConfidence.toString()
          : null,
        error: receipt.extractionError,
      },
      validation,
      documentIntegrity:
        receipt.document === null ? null : await this.documents.verifyIntegrity(receipt.document),
    };
  }

  async getAuditTrail(id: number) {
    await this.assertExists(id);
    return this.prisma.stockReceiptAudit.findMany({
      where: { receiptId: id },
      orderBy: { createdAt: "asc" },
    });
  }

  /** The original bill bytes, for an authenticated STAFF/ADMIN download. */
  async getDocument(id: number, actor: Actor) {
    const receipt = await this.prisma.stockReceipt.findUnique({
      where: { id },
      include: { document: true, supplier: true },
    });
    if (!receipt) throw new NotFoundException(`Stock receipt ${id} not found`);
    if (actor.role === Role.CUSTOMER) {
      throw new ForbiddenException("Supplier bills are not available to customers");
    }
    if (!receipt.document) {
      throw new NotFoundException("This receipt has no uploaded document");
    }
    const buffer = await this.documents.readFor(receipt.document);
    return {
      buffer,
      originalName: receipt.document.originalName,
      mimeType: receipt.document.mimeType,
    };
  }

  // ---------------------------------------------------------------------
  // Review
  // ---------------------------------------------------------------------

  /**
   * Apply human corrections to a receipt.
   *
   * Refused once the receipt is with the owner (PENDING_APPROVAL) or already
   * APPROVED, so the owner always decides on exactly the data the reviewer
   * submitted, and a posted receipt is immutable.
   */
  async update(id: number, dto: UpdateReceiptDto, actor: Actor) {
    const receipt = await this.assertEditable(id);

    if (dto.supplierId != null) {
      await this.prisma.supplier
        .findUnique({ where: { id: dto.supplierId }, select: { id: true } })
        .then((s) => {
          if (!s) throw new BadRequestException(`Supplier ${dto.supplierId} does not exist`);
        });
    }

    // Every medicine id the reviewer chose must exist BEFORE anything is written,
    // so a bad id cannot leave a half-updated receipt behind.
    const medicineIds = (dto.items ?? []).map((i) => i.medicineId).filter(isDefined);
    const medicineMrpById = new Map<number, Prisma.Decimal>();
    if (medicineIds.length > 0) {
      const existing = await this.prisma.medicine.findMany({
        where: { id: { in: medicineIds } },
        select: { id: true, mrp: true },
      });
      const found = new Set(existing.map((m) => m.id));
      const missing = medicineIds.filter((id2) => !found.has(id2));
      if (missing.length > 0) {
        throw new BadRequestException(
          `These Master Medicines do not exist: ${missing.join(", ")}. A receipt can never create a medicine.`,
        );
      }
      for (const m of existing) medicineMrpById.set(m.id, m.mrp);
    }

    const before = await this.prisma.stockReceiptItem.findMany({
      where: { receiptId: id },
      orderBy: { lineNumber: "asc" },
    });

    // The existing lines are indexed so buildItemRows can carry each line's
    // immutable extracted* values into its replacement.
    const priorByLine = new Map(before.map((line) => [line.lineNumber, line]));
    const items = dto.items
      ? this.buildItemRows(dto.items, id, priorByLine, medicineMrpById)
      : null;

    await this.prisma.$transaction(async (tx) => {
      if (items) {
        // Wholesale line replacement. Deleting and recreating is simpler and
        // safer than diffing, and it is safe because an editable receipt has
        // posted no inventory and holds no stock references (approval sets
        // inventoryBatchId, which is impossible in these statuses). The
        // `extracted*` columns of surviving line numbers are copied across by
        // buildItemRows first, so the machine's original claims survive.
        await tx.stockReceiptItem.deleteMany({ where: { receiptId: id } });
        if (items.length > 0) {
          await tx.stockReceiptItem.createMany({ data: items });
        }
      }

      const invoiceNumber = dto.invoiceNumber ?? receipt.invoiceNumber;
      const supplierId = dto.supplierId ?? receipt.supplierId;

      await tx.stockReceipt.update({
        where: { id },
        data: {
          supplierId: dto.supplierId,
          supplierName: dto.supplierName,
          supplierGstin: dto.supplierGstin,
          invoiceNumber: dto.invoiceNumber,
          invoiceDate: dto.invoiceDate ? new Date(dto.invoiceDate) : undefined,
          subtotal: dto.subtotal,
          taxTotal: dto.taxTotal,
          grandTotal: dto.grandTotal,
          // Recomputed on every save so it can never go stale relative to the
          // values it is meant to protect.
          duplicateKey: duplicateKeyFor(supplierId, invoiceNumber),
          // A receipt under active review never shows FAILED/REJECTED confusion:
          // correcting it puts it back into review.
          ...(isAllowedReceiptTransition(receipt.status, ReceiptStatus.REVIEW_REQUIRED)
            ? { status: ReceiptStatus.REVIEW_REQUIRED }
            : {}),
        },
      });

      await this.audit(tx, id, actor, ReceiptAuditAction.ITEM_CORRECTED, undefined, {
        headerChanged: buildFieldDiff(receipt, dto),
        linesBefore: before.length,
        linesAfter: items?.length ?? before.length,
      });
    });

    return this.findOne(id, actor);
  }

  /**
   * Catalogue search for a reviewer resolving one bill line, plus the engine's
   * shortlist. Read-only.
   */
  async searchMedicinesForLine(
    itemId: number,
    search: string,
    actor: Actor,
  ): Promise<{
    lineNumber: number;
    extractedProductName: string | null;
    currentMedicineId: number | null;
    currentMatchStatus: ReceiptItemMatchStatus;
    suggested: { medicineId: number; name: string; manufacturerName: string }[];
    results: {
      medicineId: number;
      name: string;
      manufacturerName: string;
      packSizeRaw: string;
      mrp: string | null;
    }[];
  }> {
    const item = await this.prisma.stockReceiptItem.findUnique({
      where: { id: itemId },
      include: { receipt: { select: { status: true } } },
    });
    if (!item) throw new NotFoundException(`Receipt line ${itemId} not found`);
    if (!isEditableStatus(item.receipt.status)) {
      throw new ConflictException(
        `This receipt is ${item.receipt.status} and can no longer be edited`,
      );
    }
    void actor;

    const term = search?.trim() || item.extractedProductName || "";
    const filters = candidateFiltersFor(term);
    const rows =
      filters.length === 0
        ? []
        : await this.prisma.medicine.findMany({
            where: { OR: filters },
            select: {
              ...MASTER_CANDIDATE_SELECT,
              mrp: true,
            },
            take: BILL_LINE_CANDIDATE_LIMIT,
            orderBy: { name: "asc" },
          });

    const match = matchBillLine(
      { lineNumber: item.lineNumber, productName: term },
      candidatesFromRows(rows),
    );

    return {
      lineNumber: item.lineNumber,
      extractedProductName: item.extractedProductName,
      currentMedicineId: item.medicineId,
      currentMatchStatus: item.matchStatus,
      // The engine's shortlist is the SUGGESTION, never an auto-apply.
      suggested: match.candidates.map((c) => ({
        medicineId: c.medicineId,
        name: c.name,
        manufacturerName: c.manufacturerName,
      })),
      results: rows.map((r) => ({
        medicineId: r.id,
        name: r.name,
        manufacturerName: r.manufacturer?.name ?? "",
        packSizeRaw: r.packSizeRaw,
        mrp: r.mrp ? r.mrp.toString() : null,
      })),
    };
  }

  /**
   * A human confirming which Master Medicine a line refers to. The ONLY way a
   * line's medicineId becomes non-null after extraction.
   */
  async confirmLineMedicine(itemId: number, medicineId: number, actor: Actor) {
    const item = await this.prisma.stockReceiptItem.findUnique({
      where: { id: itemId },
      include: { receipt: { select: { id: true, status: true } } },
    });
    if (!item) throw new NotFoundException(`Receipt line ${itemId} not found`);
    if (!isEditableStatus(item.receipt.status)) {
      throw new ConflictException(
        `This receipt is ${item.receipt.status} and can no longer be edited`,
      );
    }

    const medicine = await this.prisma.medicine.findUnique({
      where: { id: medicineId },
      select: { id: true, name: true, mrp: true },
    });
    if (!medicine) {
      throw new BadRequestException(
        `Master Medicine ${medicineId} does not exist. A receipt can never create a medicine.`,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.stockReceiptItem.update({
        where: { id: itemId },
        data: {
          medicineId,
          // A human decision, so the line is MATCHED by definition and the
          // reason records that it was confirmed rather than auto-guessed.
          matchStatus: ReceiptItemMatchStatus.MATCHED,
          matchReason: `Confirmed by ${actor.email} as "${medicine.name}"`,
          matchTier: null,
          // Fill the product name if the reviewer had not typed one.
          productName: item.productName ?? medicine.name,
          // MRP is catalogue reference data, so an EMPTY reviewed value may be
          // filled from the Master Medicine. A value already on the bill is
          // never overwritten: if the printed MRP and the catalogue disagree,
          // that discrepancy is exactly what the owner needs to see.
          mrp: item.mrp ?? medicine.mrp,
        },
      });
      await this.audit(
        tx,
        item.receipt.id,
        actor,
        ReceiptAuditAction.ITEM_CORRECTED,
        `Line ${item.lineNumber}: medicine confirmed`,
        { lineNumber: item.lineNumber, medicineId, medicineName: medicine.name },
      );
    });

    return this.findOne(item.receipt.id, actor);
  }

  // ---------------------------------------------------------------------
  // Validation
  // ---------------------------------------------------------------------

  /**
   * Run the pure validation rules and return the verdict.
   *
   * Read-only: it is safe (and intended) that the review screen calls this on
   * every keystroke, and that `submit` calls it again server-side so the
   * decision is never based on a stale client view.
   */
  async validateReceipt(
    receipt: {
      id: number;
      documentId: number | null;
      supplierId: number | null;
      supplierName: string | null;
      invoiceNumber: string | null;
      invoiceDate: Date | null;
      items: Array<{
        lineNumber: number;
        medicineId: number | null;
        matchStatus: ReceiptItemMatchStatus;
        matchReason: string | null;
        productName: string | null;
        quantity: number | null;
        freeQuantity: number | null;
        batchNumber: string | null;
        mfgDate: Date | null;
        expiryDate: Date | null;
        mrp: Prisma.Decimal | null;
        purchaseRate: Prisma.Decimal | null;
        sellingPrice: Prisma.Decimal | null;
        lineTotal: Prisma.Decimal | null;
        fieldConfidence: unknown;
      }>;
    },
    _actor?: Actor,
  ): Promise<{
    canSubmit: boolean;
    errorCount: number;
    warningCount: number;
    issues: ReceiptIssue[];
  }> {
    const medicineIds = receipt.items
      .map((i) => i.medicineId)
      .filter(isDefined);

    // Re-check existence at validation time: a medicine can be removed between
    // upload and submission, and an approved receipt must never reference a
    // row that is gone.
    const [missingMedicineIds, discontinued] = await Promise.all([
      medicineIds.length > 0
        ? this.prisma.medicine
            .findMany({ where: { id: { in: medicineIds } }, select: { id: true } })
            .then((rows) => medicineIds.filter((id) => !rows.some((r) => r.id === id)))
        : Promise.resolve([] as number[]),
      medicineIds.length > 0
        ? this.prisma.medicine
            .findMany({
              where: { id: { in: medicineIds }, isDiscontinued: true },
              select: { id: true },
            })
            .then((rows) => rows.map((r) => r.id))
        : Promise.resolve([] as number[]),
    ]);

    const duplicateInvoice = await this.findDuplicateInvoice(receipt);
    const duplicateDocumentReceipts = await this.findDuplicateDocuments(receipt);

    return validateStockReceipt(receipt, {
      missingMedicineIds,
      discontinuedMedicineIds: discontinued,
      duplicateInvoice,
      duplicateDocumentReceipts,
      lowConfidenceFields: collectLowConfidenceFields(receipt.items),
    });
  }

  /** Another receipt for the same supplier + invoice number (a WARNING). */
  private async findDuplicateInvoice(receipt: {
    id: number;
    supplierId: number | null;
    invoiceNumber: string | null;
  }) {
    const key = duplicateKeyFor(receipt.supplierId, receipt.invoiceNumber);
    if (!key) return null;
    const other = await this.prisma.stockReceipt.findFirst({
      where: { duplicateKey: key, id: { not: receipt.id } },
      select: { id: true, receiptNumber: true, status: true },
    });
    return other ? { receiptId: other.id, receiptNumber: other.receiptNumber, status: other.status } : null;
  }

  /** The same file bytes uploaded before (a WARNING). */
  private async findDuplicateDocuments(receipt: { id: number; documentId: number | null }) {
    if (receipt.documentId == null) return [];
    const document = await this.prisma.uploadedDocument.findUnique({
      where: { id: receipt.documentId },
      select: { checksumSha256: true },
    });
    if (!document) return [];
    const others = await this.prisma.uploadedDocument.findMany({
      where: {
        checksumSha256: document.checksumSha256,
        receipts: { some: { id: { not: receipt.id } } },
      },
      select: { receipts: { where: { id: { not: receipt.id } }, select: { id: true, receiptNumber: true } } },
    });
    return others.flatMap((o) =>
      o.receipts.map((r) => ({ receiptId: r.id, receiptNumber: r.receiptNumber })),
    );
  }

  // ---------------------------------------------------------------------
  // Submit / decide
  // ---------------------------------------------------------------------

  /**
   * Staff submit a reviewed receipt for the owner's decision.
   *
   * Server-side validation is re-run here regardless of what the client
   * believed: `canSubmit` is never trusted from the request. With a single
   * ERROR outstanding the request is refused with the full issue list so the
   * reviewer can see everything that still needs fixing in one pass.
   */
  async submit(id: number, actor: Actor) {
    const receipt = await this.prisma.stockReceipt.findUnique({
      where: { id },
      include: { items: { orderBy: { lineNumber: "asc" } } },
    });
    if (!receipt) throw new NotFoundException(`Stock receipt ${id} not found`);

    if (!isAllowedReceiptTransition(receipt.status, ReceiptStatus.PENDING_APPROVAL)) {
      throw new ConflictException(
        `A receipt in status ${receipt.status} cannot be submitted for approval`,
      );
    }

    const validation = await this.validateReceipt(receipt, actor);
    if (!validation.canSubmit) {
      throw new BadRequestException({
        message:
          "This receipt is not ready for approval. Resolve the errors listed in validation.issues.",
        error: "RECEIPT_NOT_READY",
        validation,
      });
    }

    const submittedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      // The status is moved with a CONDITIONAL update rather than
      // `update({ where: { id } })`. Two staff members pressing Submit at the same
      // moment would otherwise both read REVIEW_REQUIRED, both pass validation,
      // and both write — producing two SUBMITTED_FOR_APPROVAL audit entries for
      // one receipt. `updateMany` with the expected status in the WHERE clause
      // lets the database arbitrate: exactly one update matches a row, and the
      // loser is told the receipt is no longer theirs to submit.
      const moved = await tx.stockReceipt.updateMany({
        where: { id, status: ReceiptStatus.REVIEW_REQUIRED },
        data: {
          status: ReceiptStatus.PENDING_APPROVAL,
          submittedAt,
          reviewedById: actor.id,
          reviewedByEmail: actor.email,
          reviewedAt: submittedAt,
        },
      });
      if (moved.count === 0) {
        throw new ConflictException(
          "This receipt is no longer awaiting review; it was submitted by someone else.",
        );
      }
      await this.audit(
        tx,
        id,
        actor,
        ReceiptAuditAction.SUBMITTED_FOR_APPROVAL,
        `${receipt.items.length} line(s), ${validation.warningCount} warning(s) acknowledged`,
        {
          warningCount: validation.warningCount,
          warnings: validation.issues
            .filter((i) => i.severity === "WARNING")
            .map((i) => ({ code: i.code, lineNumber: i.lineNumber, message: i.message })),
        },
      );
    });

    return this.findOne(id, actor);
  }

  /**
   * THE OWNER'S APPROVAL -- and the only inventory write in the entire workflow.
   *
   * One interactive transaction covers, for every line:
   *   - re-validating (so the decision is made on current data, not the state
   *     that happened to be true at submit time),
   *   - finding or creating the InventoryBatch, with a row lock when it exists
   *     so a concurrent approval cannot lose a top-up,
   *   - writing the INWARD StockMovement,
   *   - recording quantityBefore / quantityAfter on the line,
   * and for the receipt as a whole: the status flip, the two audit entries, and
   * the duplicate-key re-assertion.
   *
   * If ANY line fails, the whole transaction rolls back: no batch is created,
   * no movement is written, and the receipt stays PENDING_APPROVAL. It is
   * therefore impossible to end up with an APPROVED receipt and partial stock.
   */
  async approve(id: number, actor: Actor, reason?: string) {
    assertOwner(actor);

    const receipt = await this.prisma.stockReceipt.findUnique({
      where: { id },
      include: { items: { orderBy: { lineNumber: "asc" } } },
    });
    if (!receipt) throw new NotFoundException(`Stock receipt ${id} not found`);

    if (!isAllowedReceiptTransition(receipt.status, ReceiptStatus.APPROVED)) {
      throw new ConflictException(
        `A receipt in status ${receipt.status} cannot be approved (it must be PENDING_APPROVAL)`,
      );
    }

    // Re-validate on the CURRENT data. Warnings do not block the owner; errors do.
    const validation = await this.validateReceipt(receipt, actor);
    if (!validation.canSubmit) {
      throw new BadRequestException({
        message:
          "This receipt can no longer be approved because it has blocking errors. Send it back for correction.",
        error: "RECEIPT_NOT_APPROVABLE",
        validation,
      });
    }

    return this.prisma.$transaction(async (tx) => {
      const postedAt = new Date();
      const posted: Array<{
        lineNumber: number;
        inventoryBatchId: number;
        quantityBefore: number;
        quantityAfter: number;
        created: boolean;
      }> = [];

      // CLAIM THE RECEIPT FIRST, with a conditional update. The status was
      // checked above, but that check happened outside this transaction: two
      // owners (or one owner double-clicking) can both read PENDING_APPROVAL,
      // both pass validation, and both begin posting. Locking the status here
      // with the expected value in the WHERE clause makes the database the
      // arbiter -- exactly one update matches a row, and the loser aborts before
      // touching a single batch or movement.
      //
      // Claiming at the START is safe precisely because the whole thing is one
      // transaction: if any line then throws, the claim is rolled back with
      // everything else and the receipt stays PENDING_APPROVAL.
      const claimed = await tx.stockReceipt.updateMany({
        where: { id, status: ReceiptStatus.PENDING_APPROVAL },
        data: {
          status: ReceiptStatus.APPROVED,
          decidedById: actor.id,
          decidedByEmail: actor.email,
          decidedAt: postedAt,
          inventoryPostedAt: postedAt,
          rejectionReason: null,
        },
      });
      if (claimed.count === 0) {
        throw new ConflictException(
          "This receipt was already decided by someone else; no stock was posted.",
        );
      }

      for (const item of receipt.items) {
        // Validation guarantees these are present and non-null; the guards make
        // the non-null assumption explicit for the type checker and would fail
        // loudly rather than posting a null into a NOT NULL column.
        if (
          item.medicineId == null ||
          item.quantity == null ||
          item.batchNumber == null ||
          item.expiryDate == null ||
          item.purchaseRate == null ||
          item.sellingPrice == null
        ) {
          throw new BadRequestException(
            `Line ${item.lineNumber} is missing a medicine, quantity, batch, expiry or price. Nothing was posted.`,
          );
        }

        // Paid + free both become sellable stock. Recorded on the movement note
        // so the split is visible in the inventory history.
        const received = item.quantity + (item.freeQuantity ?? 0);

        const existing = await tx.inventoryBatch.findUnique({
          where: {
            // The compound unique key is declared with an explicit constraint
            // name in the schema, which is what Prisma keys the input off.
            inventory_batches_medicine_id_batch_number_key: {
              medicineId: item.medicineId,
              batchNumber: item.batchNumber,
            },
          },
          select: { id: true, quantity: true },
        });

        let inventoryBatchId: number;
        let quantityBefore: number;

        if (existing) {
          // The same batch is being received again (a top-up). Lock the row so
          // two concurrent approvals cannot both read the same starting
          // quantity and one overwrite the other -- the same SELECT ... FOR
          // UPDATE discipline used by StockMovementsService.
          const locked = await tx.$queryRaw<Array<{ quantity: number }>>`
            SELECT quantity FROM inventory_batches WHERE id = ${existing.id} FOR UPDATE
          `;
          quantityBefore = locked.length > 0 ? Number(locked[0].quantity) : existing.quantity;
          const updated = await tx.inventoryBatch.update({
            where: { id: existing.id },
            data: {
              quantity: { increment: received },
              // Latest purchase economics win for a top-up; the movement row
              // below preserves the history of what this receipt paid.
              purchasePrice: item.purchaseRate,
              sellingPrice: item.sellingPrice,
              supplierId: receipt.supplierId,
            },
            select: { id: true },
          });
          inventoryBatchId = updated.id;
        } else {
          const createdBatch = await tx.inventoryBatch.create({
            data: {
              medicineId: item.medicineId,
              batchNumber: item.batchNumber,
              expiryDate: item.expiryDate,
              quantity: received,
              purchasePrice: item.purchaseRate,
              sellingPrice: item.sellingPrice,
              supplierId: receipt.supplierId,
              minimumStockThreshold: 0,
            },
            select: { id: true },
          });
          inventoryBatchId = createdBatch.id;
          quantityBefore = 0;
        }

        const quantityAfter = quantityBefore + received;

        await tx.stockMovement.create({
          data: {
            inventoryBatchId,
            type: MovementType.INWARD,
            // An approved supplier bill is the ONLY thing allowed to stamp
            // SUPPLIER_RECEIPT, which is what separates a real delivery from a
            // hand-keyed stock-in in the admin ledger.
            source: MovementSource.SUPPLIER_RECEIPT,
            delta: received,
            quantityBefore,
            quantityAfter,
            notes:
              (item.freeQuantity ?? 0) > 0
                ? `Stock receipt ${receipt.receiptNumber} (includes ${item.freeQuantity} free)`
                : `Stock receipt ${receipt.receiptNumber}`,
            // The receipt number is the business reference that ties the
            // inventory ledger back to the purchase document.
            referenceNumber: receipt.receiptNumber,
            performedBy: actor.email,
            performedByUserId: actor.id,
          },
        });

        await tx.stockReceiptItem.update({
          where: { id: item.id },
          data: { inventoryBatchId, quantityBefore, quantityAfter },
        });

        posted.push({
          lineNumber: item.lineNumber,
          inventoryBatchId,
          quantityBefore,
          quantityAfter,
          created: existing === null,
        });
      }

      // The APPROVED status and decision fields were already written by the
      // conditional claim at the top of this transaction.
      await this.audit(tx, id, actor, ReceiptAuditAction.APPROVED, reason ?? undefined, {
        lineCount: posted.length,
      });
      await this.audit(tx, id, actor, ReceiptAuditAction.INVENTORY_POSTED, undefined, {
        postedAt: postedAt.toISOString(),
        batches: posted,
      });

      return { id, status: ReceiptStatus.APPROVED, posted };
    });
  }

  /**
   * The owner rejecting a receipt. NO inventory is touched, ever -- there is no
   * code path from REJECTED to an inventory write.
   */
  async reject(id: number, actor: Actor, reason?: string) {
    assertOwner(actor);
    if (!reason || reason.trim().length < 3) {
      throw new BadRequestException("A rejection reason is required so staff know what to fix");
    }

    const receipt = await this.assertExists(id);
    if (!isAllowedReceiptTransition(receipt.status, ReceiptStatus.REJECTED)) {
      throw new ConflictException(`A receipt in status ${receipt.status} cannot be rejected`);
    }

    const decidedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      // Conditional for the same reason approve() claims the receipt: reject is
      // the owner's other irreversible decision, and without the status in the
      // WHERE clause an approve/reject race could produce two conflicting
      // decisions (and, worse, two audit trails) for one receipt.
      const decided = await tx.stockReceipt.updateMany({
        where: { id, status: ReceiptStatus.PENDING_APPROVAL },
        data: {
          status: ReceiptStatus.REJECTED,
          decidedById: actor.id,
          decidedByEmail: actor.email,
          decidedAt,
          rejectionReason: reason.trim(),
        },
      });
      if (decided.count === 0) {
        throw new ConflictException("This receipt was already decided by someone else.");
      }
      await this.audit(tx, id, actor, ReceiptAuditAction.REJECTED, reason.trim());
    });

    return this.findOne(id, actor);
  }

  // ---------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------

  private async assertExists(id: number) {
    const receipt = await this.prisma.stockReceipt.findUnique({ where: { id } });
    if (!receipt) throw new NotFoundException(`Stock receipt ${id} not found`);
    return receipt;
  }

  /** 404 if missing, 409 if the status no longer allows edits. */
  private async assertEditable(id: number) {
    const receipt = await this.assertExists(id);
    if (!isEditableStatus(receipt.status)) {
      throw new ConflictException(
        `A receipt in status ${receipt.status} can no longer be edited. ` +
          (receipt.status === ReceiptStatus.PENDING_APPROVAL
            ? "It is awaiting the owner's decision."
            : "It has been approved and posted."),
      );
    }
    return receipt;
  }

  private async assertSupplierExists(tx: Tx, supplierId: number): Promise<void> {
    const supplier = await tx.supplier.findUnique({
      where: { id: supplierId },
      select: { id: true },
    });
    if (!supplier) {
      throw new BadRequestException(`Supplier ${supplierId} does not exist`);
    }
  }

  /**
   * Build StockReceiptItem rows from a DTO for a known receipt.
   *
   * The reviewed columns come from the DTO; the `extracted*` columns are carried
   * over UNCHANGED from the line being replaced, matched on `lineNumber`. That
   * asymmetry is deliberate and load-bearing:
   *
   *   - A line with no prior row (a hand-typed line, or one the reviewer added
   *     to the bill) has no machine output, so its `extracted*` columns are
   *     explicitly null rather than back-filled from the reviewed value. "What
   *     the machine said" and "what the human said" stay distinguishable, which
   *     is the only reason both are stored.
   *   - A line that DID come from extraction keeps its original machine output
   *     forever, even after the reviewer corrects the value. The correction
   *     history stays auditable, and `extracted* vs reviewed` stays
   *     computable, because a wholesale delete/recreate would otherwise destroy
   *     the evidence of what the OCR actually claimed.
   *
   * `isManual` follows the same rule: it describes how the line ORIGINATED, not
   * who last touched it.
   */
  private buildItemRows(
    items: UpsertReceiptItemDto[],
    receiptId: number,
    prior: ReadonlyMap<number, PriorItem> = new Map(),
    medicineMrpById: ReadonlyMap<number, Prisma.Decimal> = new Map(),
  ): Prisma.StockReceiptItemCreateManyInput[] {
    const date = (value: string | undefined) => (value ? new Date(value) : null);
    return items.map((item) => {
      const existing = prior.get(item.lineNumber);
      // A reviewed MRP always wins. Only an EMPTY one is filled from the Master
      // Medicine, exactly as confirmLineMedicine does — so choosing a medicine
      // through either path leaves the line in the same state, and a printed
      // MRP that disagrees with the catalogue is still visible to the owner.
      const mrp =
        item.mrp ??
        existing?.mrp ??
        (item.medicineId == null ? null : (medicineMrpById.get(item.medicineId) ?? null));
      return {
        receiptId,
        lineNumber: item.lineNumber,
        // ---- machine output: preserved from the line being replaced ----
        extractedProductName: existing?.extractedProductName ?? null,
        extractedQuantity: existing?.extractedQuantity ?? null,
        extractedBatchNumber: existing?.extractedBatchNumber ?? null,
        extractedMfgDate: existing?.extractedMfgDate ?? null,
        extractedExpiryDate: existing?.extractedExpiryDate ?? null,
        extractedMrp: existing?.extractedMrp ?? null,
        extractedPurchaseRate: existing?.extractedPurchaseRate ?? null,
        extractedLineTotal: existing?.extractedLineTotal ?? null,
        extractedRawLine: existing?.extractedRawLine ?? null,
        // ---- reviewed values, always from the DTO ----
        medicineId: item.medicineId ?? null,
        // A line with a chosen medicine is matched; one without is not. There is
        // no third option and nothing is ever auto-guessed here.
        matchStatus: item.medicineId
          ? ReceiptItemMatchStatus.MATCHED
          : ReceiptItemMatchStatus.UNMATCHED,
        matchReason: item.medicineId ? "Selected by reviewer" : null,
        productName: item.productName ?? null,
        quantity: item.quantity ?? null,
        freeQuantity: item.freeQuantity ?? null,
        batchNumber: item.batchNumber ?? null,
        mfgDate: date(item.mfgDate),
        expiryDate: date(item.expiryDate),
        mrp,
        purchaseRate: item.purchaseRate ?? null,
        sellingPrice: item.sellingPrice ?? null,
        discountPercent: item.discountPercent ?? null,
        taxRate: item.taxRate ?? null,
        taxAmount: item.taxAmount ?? null,
        lineTotal: item.lineTotal ?? null,
        isManual: existing ? existing.isManual : true,
      };
    });
  }
}
function isDefined<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

/**
 * The subset of an existing StockReceiptItem needed to carry its immutable
 * machine output across a reviewed edit. Everything here is read-only.
 */
type PriorItem = Pick<
  StockReceiptItem,
  | "extractedProductName"
  | "extractedQuantity"
  | "extractedBatchNumber"
  | "extractedMfgDate"
  | "extractedExpiryDate"
  | "extractedMrp"
  | "extractedPurchaseRate"
  | "extractedLineTotal"
  | "extractedRawLine"
  | "isManual"
  | "mrp"
>;

/** A JSON-safe before/after pair for the audit payload. */
type FieldChange = { from: string | number | null; to: string | number | null };

/** The fields a reviewer actually changed, for the audit payload. */
function buildFieldDiff(
  receipt: { supplierName: string | null; invoiceNumber: string | null; invoiceDate: Date | null },
  dto: UpdateReceiptDto,
): Record<string, FieldChange> {
  const diff: Record<string, FieldChange> = {};
  if (dto.supplierName !== undefined && dto.supplierName !== receipt.supplierName) {
    diff.supplierName = { from: receipt.supplierName, to: dto.supplierName };
  }
  if (dto.invoiceNumber !== undefined && dto.invoiceNumber !== receipt.invoiceNumber) {
    diff.invoiceNumber = { from: receipt.invoiceNumber, to: dto.invoiceNumber };
  }
  if (
    dto.invoiceDate !== undefined &&
    new Date(dto.invoiceDate).getTime() !== receipt.invoiceDate?.getTime()
  ) {
    diff.invoiceDate = {
      from: receipt.invoiceDate ? receipt.invoiceDate.toISOString() : null,
      to: dto.invoiceDate,
    };
  }
  return diff;
}

/**
 * Flatten the per-field confidence maps stored on the items into the
 * `lowConfidenceFields` shape the pure validator expects. Any field whose
 * stored confidence is a number below the threshold is reported; a missing
 * confidence is deliberately NOT reported as low (the validator has its own
 * rule that a receipt with unknown confidence still requires review).
 */
function collectLowConfidenceFields(
  items: Array<{ lineNumber: number; fieldConfidence: unknown }>,
): { lineNumber: number | null; field: string; confidence: number }[] {
  const out: { lineNumber: number | null; field: string; confidence: number }[] = [];
  for (const item of items) {
    // Prisma returns a JSON column as an already-parsed value, but the column is
    // `Json` and a value written by an older build or a raw SQL fix-up can still
    // arrive as a string, so both shapes are accepted. Anything else is skipped
    // rather than guessed at.
    let parsed: unknown = item.fieldConfidence;
    if (typeof parsed === "string") {
      try {
        parsed = JSON.parse(parsed);
      } catch {
        continue; // A malformed blob reports no per-field confidence.
      }
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) continue;
    for (const [field, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "number" && Number.isFinite(value)) {
        out.push({ lineNumber: item.lineNumber, field, confidence: value });
      }
    }
  }
  return out;
}
