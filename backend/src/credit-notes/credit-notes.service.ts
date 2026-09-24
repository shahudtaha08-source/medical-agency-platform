import { Injectable, NotFoundException } from "@nestjs/common";
import { PaymentProvider, PaymentStatus, PricingTaxMode, Prisma, Role } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";
import { financialYearFor, formatCreditNoteNumber } from "./credit-note-numbering";
import { QueryCreditNotesDto } from "./dto/query-credit-notes.dto";

type Tx = Prisma.TransactionClient;

const P2002 = "P2002";

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string })?.code === P2002;
}

/** The single, fixed reason written on every credit note (never client-supplied). */
const FULL_REFUND_REASON = "Full refund of the invoice amount";

/**
 * Controlled creation failure. Like InvoiceError (Phase 5.7), this is a
 * coded domain error the controller maps to HTTP. Nothing here ever falls
 * back to a default amount, rate, mode, state, GSTIN, or invoice number —
 * a credit note is simply never created when reconciliation cannot be exact.
 */
export type CreditNoteErrorCode =
  | "PAYMENT_NOT_FOUND"
  | "PAYMENT_NOT_REFUNDED"
  | "UNSUPPORTED_PROVIDER"
  | "REFUND_METADATA_INCOMPLETE"
  | "ORDER_NOT_FOUND"
  | "INVOICE_NOT_FOUND"
  | "INVALID_INVOICE"
  | "MISSING_SELLER_PROFILE"
  | "PENDING_TAX_MODE"
  | "CURRENCY_MISMATCH"
  | "REFUND_AMOUNT_MISMATCH"
  | "INVOICE_REFUND_MISMATCH";

export class CreditNoteError extends Error {
  readonly code: CreditNoteErrorCode;

  constructor(code: CreditNoteErrorCode, message: string) {
    super(message);
    this.name = "CreditNoteError";
    this.code = code;
  }
}

/**
 * CreditNotesService (Phase 5.9 — Credit Note Foundation).
 *
 * CREATION CONTRACT — `createCreditNoteForRefund(paymentId)` is an INTERNAL,
 * transactional operation that documents the FULL refund of an order's
 * payment (Phase 5.8) by REVERSING the order's already-issued invoice
 * (Phase 5.7). There is NO public create endpoint and NO auto-trigger from
 * the refund endpoint: creation is always an explicit internal (or guarded
 * STAFF/ADMIN) call.
 *
 *   1. Idempotent: one refund → one credit note. A payment that already has
 *      one returns it unchanged (short-circuit read inside the transaction);
 *      a concurrent duplicate loses on the unique payment_id constraint
 *      (P2002) and re-reads the winner's row. credit_note_number is also
 *      UNIQUE — a number is never minted twice.
 *   2. The authoritative payment/refund row is LOCKED (SELECT ... FOR UPDATE)
 *      so concurrent attempts for the same payment serialize on ONE creation.
 *   3. Reads ONLY authoritative historical data:
 *        - the REFUNDED Payment + its complete Phase 5.8 refund metadata
 *          (providerRefundId / refundedAt / refundAmount / refundCurrency) —
 *          a missing/incomplete refund state FAILS creation,
 *        - the order's issued Invoice + its frozen InvoiceItems — amounts,
 *          tax (CGST/SGST/IGST/cess), rates, HSN, taxability, and the
 *          seller/buyer/POS identity are REVERSED verbatim from those rows.
 *          NO GST formula is re-run and no live MedicineTaxClassification,
 *          BusinessProfile identity, or CustomerBillingProfile is ever read.
 *        - tax mode → BusinessProfile.pricingTaxMode (PENDING FAILS creation,
 *          mirroring the Phase 5.7 invoice contract).
 *   4. RECONCILIATION — fail closed, never invent:
 *        - Payment.status must be REFUNDED, provider RAZORPAY (MANUAL has no
 *          valid invoice/refund relationship), refund metadata complete,
 *        - the FULL refund must equal Payment.amount EXACTLY
 *          (refundAmount == amount),
 *        - the REVERSED invoice total must equal the refunded payment amount
 *          EXACTLY (Invoice.totalAmount == Payment.amount), and
 *        - currencies must match.
 *      Any mismatch throws a coded CreditNoteError — a credit note is never
 *      created with a guessed amount, a partial reversal, or rounding drift.
 *   5. Numbering: credit note number = CN/{financialYear}/{sequence:06d},
 *      where the sequence comes from the DB-backed credit_note_number_counters
 *      row (atomic upsert increment — never MAX+1, random, timestamp, or
 *      client-supplied). A SEPARATE series/table from invoices. Financial year
 *      follows April 1 – March 31 (shared logic).
 *   6. IMMUTABLE: only create + read exist. There is NO update, delete, or
 *      void method anywhere — nothing can edit or remove a frozen credit note
 *      or any referenced upstream row.
 *
 * READ CONTRACT — `findByOrder(orderId, user)` serves GET /api/orders/:orderId/credit-note:
 *   CUSTOMER sees only their own order's credit note (foreign / nonexistent →
 *   the same 404, no existence leak); STAFF/ADMIN see any order. The stored
 *   credit note is returned AS-IS — never recalculated. An existing order
 *   with no credit note yet returns null (200).
 */
@Injectable()
export class CreditNotesService {
  constructor(private readonly prisma: PrismaService) {}

  async createCreditNoteForRefund(paymentId: number) {
    return this.prisma.$transaction((tx) => this.buildCreditNote(tx, paymentId));
  }

  /**
   * STAFF/ADMIN create entry point (POST /api/orders/:orderId/credit-note).
   * Resolves the order's single payment then delegates to the internal,
   * idempotent core. Nothing from the body (always empty) reaches this code.
   */
  async createForOrder(orderId: number) {
    const payment = await this.prisma.payment.findUnique({ where: { orderId } });
    if (!payment) {
      throw new NotFoundException("No payment has been initiated for this order");
    }
    return this.createCreditNoteForRefund(payment.id);
  }

  private async buildCreditNote(tx: Tx, paymentId: number) {
    // ---- 1. Idempotency: one refund → one credit note, returned unchanged ----
    const existing = await tx.creditNote.findUnique({
      where: { paymentId },
      include: { items: { orderBy: { id: "asc" } } },
    });
    if (existing) {
      return existing;
    }

    // ---- 2. Lock the authoritative payment/refund row. Concurrent attempts
    //         for the same payment serialize here; the DB unique on
    //         credit_notes.payment_id is the final safety net. ----
    const paymentRows = await tx.$queryRaw<Array<{ id: number }>>`
      SELECT id FROM payments WHERE id = ${paymentId} FOR UPDATE
    `;
    if (paymentRows.length === 0) {
      throw new CreditNoteError("PAYMENT_NOT_FOUND", `Payment #${paymentId} not found`);
    }

    const payment = await tx.payment.findUnique({ where: { id: paymentId } });
    if (!payment) {
      throw new CreditNoteError("PAYMENT_NOT_FOUND", `Payment #${paymentId} not found`);
    }

    // ---- 3. Eligibility: a COMPLETE, authoritative FULL refund only ----
    if (payment.status !== PaymentStatus.REFUNDED) {
      throw new CreditNoteError(
        "PAYMENT_NOT_REFUNDED",
        `Payment #${paymentId} is ${payment.status} — only a REFUNDED payment can produce a credit note`,
      );
    }
    if (payment.provider !== PaymentProvider.RAZORPAY) {
      throw new CreditNoteError(
        "UNSUPPORTED_PROVIDER",
        `Payment #${paymentId} is a ${payment.provider} payment — it has no valid invoice/refund relationship behind a credit note`,
      );
    }
    if (!payment.providerRefundId || !payment.refundedAt || !payment.refundAmount || !payment.refundCurrency) {
      throw new CreditNoteError(
        "REFUND_METADATA_INCOMPLETE",
        `Payment #${paymentId} is REFUNDED but its Phase 5.8 refund reconciliation metadata is incomplete — credit note cannot be created`,
      );
    }
    if (payment.refundCurrency !== payment.currency) {
      throw new CreditNoteError(
        "CURRENCY_MISMATCH",
        `Payment #${paymentId} refund currency ${payment.refundCurrency} does not match payment currency ${payment.currency}`,
      );
    }
    if (payment.refundAmount.toFixed(2) !== payment.amount.toFixed(2)) {
      throw new CreditNoteError(
        "REFUND_AMOUNT_MISMATCH",
        `Payment #${paymentId} refund amount ${payment.refundAmount.toFixed(2)} is not the full Payment.amount ${payment.amount.toFixed(2)} — the credit note cannot reconcile`,
      );
    }

    // ---- 4. The order + its issued invoice (with frozen lines) ----
    const order = await tx.order.findUnique({
      where: { id: payment.orderId },
      include: { invoice: { include: { items: { orderBy: { id: "asc" } } } } },
    });
    if (!order) {
      throw new CreditNoteError("ORDER_NOT_FOUND", `Order #${payment.orderId} not found`);
    }
    const invoice = order.invoice;
    if (!invoice) {
      throw new CreditNoteError(
        "INVOICE_NOT_FOUND",
        `Order #${payment.orderId} has no issued invoice — a credit note can only reverse an existing invoice`,
      );
    }
    if (invoice.items.length === 0) {
      throw new CreditNoteError(
        "INVALID_INVOICE",
        `Invoice ${invoice.invoiceNumber} has no line items — it is incomplete and cannot be reversed`,
      );
    }

    // ---- 5. Business/tax configuration must be decided (mirrors Phase 5.7) ----
    const seller = await tx.businessProfile.findUnique({ where: { id: 1 } });
    if (!seller) {
      throw new CreditNoteError(
        "MISSING_SELLER_PROFILE",
        "Seller business profile is missing — credit note cannot be created",
      );
    }
    if (seller.pricingTaxMode === PricingTaxMode.PENDING) {
      throw new CreditNoteError(
        "PENDING_TAX_MODE",
        "Seller pricing tax mode is PENDING — credit note cannot be created until it is decided",
      );
    }

    // ---- 6. Reconciliation — fail closed, never invent a difference ----
    if (invoice.currency !== payment.currency) {
      throw new CreditNoteError(
        "CURRENCY_MISMATCH",
        `Invoice ${invoice.invoiceNumber} currency ${invoice.currency} does not match payment ${payment.currency}`,
      );
    }
    if (invoice.totalAmount.toFixed(2) !== payment.amount.toFixed(2)) {
      throw new CreditNoteError(
        "INVOICE_REFUND_MISMATCH",
        `Invoice ${invoice.invoiceNumber} total ${invoice.totalAmount.toFixed(2)} does not reconcile exactly with the refunded payment amount ${payment.amount.toFixed(2)} — credit note creation fails closed`,
      );
    }

    // ---- 7. Server-side number allocation (separate CN series + FY) ----
    const issuedAt = new Date();
    const financialYear = financialYearFor(issuedAt);
    const { lastSequence: sequence } = await this.allocateSequence(tx, financialYear);
    const creditNoteNumber = formatCreditNoteNumber(financialYear, sequence);

    // ---- 8. Immutable create — tax REVERSED verbatim from the frozen
    //         invoice (no re-calculation, no live reads) ----
    try {
      return await tx.creditNote.create({
        data: {
          creditNoteNumber,
          financialYear,
          issuedAt,
          taxMode: invoice.taxMode,
          currency: invoice.currency,
          reason: FULL_REFUND_REASON,
          orderId: order.id,
          paymentId: payment.id,
          invoiceId: invoice.id,
          originalInvoiceNumber: invoice.invoiceNumber,
          originalInvoiceDate: invoice.invoiceDate,

          sellerLegalName: invoice.sellerLegalName,
          sellerTradeName: invoice.sellerTradeName,
          sellerGstin: invoice.sellerGstin,
          sellerPan: invoice.sellerPan,
          sellerAddressLine1: invoice.sellerAddressLine1,
          sellerAddressLine2: invoice.sellerAddressLine2,
          sellerCity: invoice.sellerCity,
          sellerState: invoice.sellerState,
          sellerStateCode: invoice.sellerStateCode,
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
          buyerStateCode: invoice.buyerStateCode,
          buyerPincode: invoice.buyerPincode,

          placeOfSupplyState: invoice.placeOfSupplyState,
          placeOfSupplyStateCode: invoice.placeOfSupplyStateCode,

          grossAmount: invoice.grossAmount.toFixed(2),
          taxableAmount: invoice.taxableAmount.toFixed(2),
          cgstAmount: invoice.cgstAmount.toFixed(2),
          sgstAmount: invoice.sgstAmount.toFixed(2),
          igstAmount: invoice.igstAmount.toFixed(2),
          cessAmount: invoice.cessAmount.toFixed(2),
          totalTax: invoice.totalTax.toFixed(2),
          totalAmount: invoice.totalAmount.toFixed(2),

          items: {
            create: invoice.items.map((line) => ({
              invoiceItemId: line.id,
              medicineId: line.medicineId,
              medicineName: line.medicineName,
              manufacturerName: line.manufacturerName,
              packSize: line.packSize,
              hsnCode: line.hsnCode,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              taxability: line.taxability,
              gstRate: line.gstRate ? line.gstRate.toFixed(2) : null,
              cessRate: line.cessRate ? line.cessRate.toFixed(2) : null,
              taxableAmount: line.taxableAmount.toFixed(2),
              cgstAmount: line.cgstAmount.toFixed(2),
              sgstAmount: line.sgstAmount.toFixed(2),
              igstAmount: line.igstAmount.toFixed(2),
              cessAmount: line.cessAmount.toFixed(2),
              totalTax: line.totalTax.toFixed(2),
              lineTotal: line.lineTotal.toFixed(2),
            })),
          },
        },
        include: { items: { orderBy: { id: "asc" } } },
      });
    } catch (err) {
      // A concurrent duplicate for the same payment lost the race — return the
      // winner's frozen credit note unchanged (idempotency under concurrency).
      if (isUniqueViolation(err)) {
        const winner = await tx.creditNote.findUnique({
          where: { paymentId: payment.id },
          include: { items: { orderBy: { id: "asc" } } },
        });
        if (winner) return winner;
      }
      throw err;
    }
  }

  /**
   * Allocate the next credit-note sequence for a financial year — an ATOMIC
   * upsert increment under the unique financial_year key on the SEPARATE
   * credit_note_number_counters table (two concurrent creations can never mint
   * the same number; a rolled-back transaction rolls its allocation back).
   */
  private allocateSequence(tx: Tx, financialYear: string): Promise<{ lastSequence: number }> {
    return tx.creditNoteNumberCounter.upsert({
      where: { financialYear },
      update: { lastSequence: { increment: 1 } },
      create: { financialYear, lastSequence: 1 },
      select: { lastSequence: true },
    });
  }

  /**
   * Read the stored credit note for an order (GET route).
   *
   * CUSTOMER: own order only — a foreign or nonexistent id is the same 404
   * (no existence leak), mirroring OrdersService.findOrder / InvoiceService.
   * STAFF/ADMIN: any order's credit note. Returns the FROZEN stored credit
   * note (with items) exactly as created — never recalculated — or null when
   * the order has no credit note yet.
   */
  /**
   * GET /api/credit-notes — the STAFF/ADMIN credit-note register (Phase 5.11).
   *
   * Server-side paginated list of the FROZEN stored credit notes with safe
   * filters (credit-note number, original invoice number, order id, buyer
   * email, issue-date range) applied purely as Prisma `where` conditions over
   * stored columns — nothing is recalculated and no free-text/SQL reaches the
   * database. Register rows are a safe subset: no line items, no credentials,
   * nothing that references live profiles after creation, and amounts returned
   * as fixed-2 strings.
   */
  async findAllRegister(query: QueryCreditNotesDto) {
    const {
      page = 1,
      pageSize = 20,
      creditNoteNumber,
      invoiceNumber,
      orderId,
      customerEmail,
      fromDate,
      toDate,
    } = query;

    const where: Prisma.CreditNoteWhereInput = {};
    if (creditNoteNumber && creditNoteNumber.trim().length > 0) {
      where.creditNoteNumber = { contains: creditNoteNumber, mode: "insensitive" };
    }
    if (invoiceNumber && invoiceNumber.trim().length > 0) {
      where.originalInvoiceNumber = { contains: invoiceNumber, mode: "insensitive" };
    }
    if (orderId) where.orderId = orderId;
    if (customerEmail && customerEmail.trim().length > 0) {
      where.buyerEmail = { contains: customerEmail, mode: "insensitive" };
    }
    if (fromDate || toDate) {
      where.issuedAt = {
        ...(fromDate ? { gte: new Date(`${fromDate}T00:00:00.000Z`) } : {}),
        ...(toDate ? { lte: new Date(`${toDate}T23:59:59.999Z`) } : {}),
      };
    }

    const [total, rows] = await Promise.all([
      this.prisma.creditNote.count({ where }),
      this.prisma.creditNote.findMany({
        where,
        orderBy: [{ issuedAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          creditNoteNumber: true,
          financialYear: true,
          issuedAt: true,
          taxMode: true,
          currency: true,
          reason: true,
          orderId: true,
          paymentId: true,
          invoiceId: true,
          originalInvoiceNumber: true,
          originalInvoiceDate: true,
          sellerLegalName: true,
          sellerGstin: true,
          buyerFullName: true,
          buyerEmail: true,
          taxableAmount: true,
          totalTax: true,
          totalAmount: true,
          createdAt: true,
        },
      }),
    ]);

    const data = rows.map((row) => ({
      ...row,
      taxableAmount: row.taxableAmount.toFixed(2),
      totalTax: row.totalTax.toFixed(2),
      totalAmount: row.totalAmount.toFixed(2),
    }));

    const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
    return { data, meta: { page, pageSize, total, totalPages } };
  }

  async findByOrder(orderId: number, user: AuthenticatedUser) {
    if (user.role === Role.CUSTOMER) {
      const order = await this.prisma.order.findFirst({
        where: { id: orderId, userId: user.id },
        select: { id: true },
      });
      if (!order) {
        throw new NotFoundException("Order not found");
      }
      return this.prisma.creditNote.findFirst({
        where: { orderId: order.id },
        include: { items: { orderBy: { id: "asc" } } },
      });
    }

    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true },
    });
    if (!order) {
      throw new NotFoundException("Order not found");
    }
    return this.prisma.creditNote.findFirst({
      where: { orderId: order.id },
      include: { items: { orderBy: { id: "asc" } } },
    });
  }
}