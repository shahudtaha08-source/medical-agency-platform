import { Injectable, NotFoundException, Optional } from "@nestjs/common";
import { NotificationEventType, NotificationReferenceType, PricingTaxMode, Prisma, Role } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";
import { NotificationsService } from "../notifications/notifications.service";
import { calculateGstDocument, GstValidationError, type GstDocumentResult, type TaxCalculationInput } from "../gst";
import { financialYearFor, formatInvoiceNumber } from "./invoice-numbering";
import { businessDayRange } from "../common/date/business-day";
import { QueryInvoicesDto } from "./dto/query-invoices.dto";

type Tx = Prisma.TransactionClient;

const P2002 = "P2002";

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string })?.code === P2002;
}

/**
 * Controlled creation failure. The engine's own `GstValidationError` (also a
 * controlled, coded domain error) is deliberately NOT wrapped — both error
 * types surface intact so callers can assert on machine-readable codes.
 * Nothing here ever falls back to a default rate, mode, state, or GSTIN.
 */
export type InvoiceErrorCode =
  | "ORDER_NOT_FOUND"
  | "MISSING_BILLING_SNAPSHOT"
  | "MISSING_SELLER_PROFILE"
  | "PENDING_TAX_MODE"
  | "MISSING_TAX_CLASSIFICATION";

export class InvoiceError extends Error {
  readonly code: InvoiceErrorCode;

  constructor(code: InvoiceErrorCode, message: string) {
    super(message);
    this.name = "InvoiceError";
    this.code = code;
  }
}

/**
 * InvoiceService (Phase 5.7 — Immutable GST Invoice Foundation).
 *
 * CREATION CONTRACT — `createInvoiceForOrder(orderId)` is an INTERNAL,
 * transactional operation. There is NO public create endpoint and NO
 * auto-trigger from order movement, payment success, webhooks, or cancellation
 * in this phase: creation is always an explicit internal call.
 *
 *   1. Idempotent: an order that already has an invoice returns that invoice
 *      unchanged (short-circuit read inside the transaction); a concurrent
 *      duplicate loses on the unique order_id constraint (P2002) and re-reads
 *      the winner's row. One invoice per order, forever.
 *   2. Reads ONLY authoritative historical data:
 *        - commercial → the order's immutable OrderItem snapshots (never the
 *          current ShopMedicine / Medicine / inventory prices),
 *        - tax / HSN → MedicineTaxClassification per medicine (a missing
 *          classification FAILS creation — never a guessed rate or HSN),
 *        - seller / buyer / POS → the frozen OrderBillingSnapshot (a missing
 *          snapshot FAILS creation; the live BusinessProfile / CustomerBillingProfile
 *          are never read for those values),
 *        - tax mode → BusinessProfile.pricingTaxMode (PENDING FAILS creation —
 *          INCLUSIVE/EXCLUSIVE is never assumed),
 *        - GST math → the Phase 5.6 pure GST engine (calculateGstDocument).
 *          This service contains NO tax formula of its own. Every engine
 *          validation failure (PENDING taxability, missing rate, missing
 *          seller/POS state) propagates as a controlled domain error — the
 *          invoice is simply never created.
 *   3. Numbering: invoice number = INV/{financialYear}/{sequence:06d}, where
 *      the sequence comes from the DB-backed invoice_number_counters row
 *      (atomic upsert increment — never MAX+1, random, timestamp, or
 *      client-supplied). Financial year follows April 1 – March 31.
 *   4. IMMUTABLE: only create + read exist. There is NO update, delete, or
 *      void method anywhere — nothing can edit or remove a frozen invoice.
 *      (Credit notes / cancellations / refunds are separate phases.)
 *
 * READ CONTRACT — `findByOrder(orderId, user)` serves GET /api/orders/:orderId/invoice:
 *   CUSTOMER sees only their own order's invoice (foreign / nonexistent → the
 *   same 404, no existence leak); STAFF/ADMIN see any order. The stored invoice
 *   is returned AS-IS — never recalculated, never merged with live tax data.
 *   An existing order with no invoice yet returns null (200), mirroring the
 *   Phase 5.5 snapshot read contract.
 */
@Injectable()
export class InvoiceService {
  constructor(
    private readonly prisma: PrismaService,
    // Opt-in, non-blocking notification dispatch after invoice creation.
    // @Optional() keeps unit tests that construct the service directly green.
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  async createInvoiceForOrder(orderId: number) {
    const { invoice, created } = await this.prisma.$transaction((tx) =>
      this.buildInvoice(tx, orderId),
    );

    // Dispatch BILL_READY ONLY after the creation transaction has COMMITTED, so
    // the notification's recipient/document lookup (which uses the root client)
    // sees the committed invoice instead of racing an uncommitted row and being
    // silently skipped. It is also gated on `created` so an idempotent re-read
    // or a lost P2002 race (both of which return another call's invoice) never
    // double-sends. The call is fire-and-forget and wrapped: a notification
    // problem can never fail or roll back the invoice that is already committed.
    if (created) {
      try {
        this.notifications?.notifyReferenceSafely(
          NotificationReferenceType.INVOICE,
          invoice.id,
          NotificationEventType.BILL_READY,
        );
      } catch {
        // A notification failure must never affect the committed invoice.
      }
    }

    return invoice;
  }

  private async buildInvoice(tx: Tx, orderId: number) {
    // ---- 1. Idempotency: one invoice per order, returned unchanged ----
    const existing = await tx.invoice.findUnique({
      where: { orderId },
      include: { items: { orderBy: { id: "asc" } } },
    });
    if (existing) {
      return { invoice: existing, created: false };
    }

    // ---- 2. The order (owns the lookup) with its immutable commercial rows
    //         + the frozen billing snapshot + the order's single payment ----
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: {
        items: { orderBy: { id: "asc" } },
        billingSnapshot: true,
        payment: true,
      },
    });
    if (!order) {
      throw new InvoiceError("ORDER_NOT_FOUND", `Order #${orderId} not found`);
    }

    const snapshot = order.billingSnapshot;
    if (!snapshot) {
      throw new InvoiceError(
        "MISSING_BILLING_SNAPSHOT",
        `Order #${orderId} has no billing snapshot — invoice cannot be created`,
      );
    }

    // ---- 3. Seller configuration: the explicit, authoritative tax mode ----
    const seller = await tx.businessProfile.findUnique({ where: { id: 1 } });
    if (!seller) {
      throw new InvoiceError(
        "MISSING_SELLER_PROFILE",
        "Seller business profile is missing — invoice cannot be created",
      );
    }
    if (seller.pricingTaxMode === PricingTaxMode.PENDING) {
      throw new InvoiceError(
        "PENDING_TAX_MODE",
        "Seller pricing tax mode is PENDING — invoice cannot be created until it is decided",
      );
    }
    const taxMode: TaxCalculationInput["taxMode"] =
      seller.pricingTaxMode === PricingTaxMode.INCLUSIVE ? "INCLUSIVE" : "EXCLUSIVE";

    // ---- 4. Build engine inputs from HISTORICAL rows only ----
    const engineInputs: TaxCalculationInput[] = [];
    const sources: Array<{
      orderItem: (typeof order.items)[number];
      taxability: TaxCalculationInput["taxability"];
      hsnCode: string | null;
    }> = [];
    const classificationByMedicine = new Map<
      number,
      { taxability: TaxCalculationInput["taxability"]; gstRate: Prisma.Decimal | null; hsnCode: string | null; cessRate: Prisma.Decimal | null } | null
    >();

    for (const item of order.items) {
      let classification = classificationByMedicine.get(item.medicineId);
      if (classification === undefined) {
        classification = await tx.medicineTaxClassification.findUnique({
          where: { medicineId: item.medicineId },
          select: { taxability: true, gstRate: true, hsnCode: true, cessRate: true },
        });
        classificationByMedicine.set(item.medicineId, classification);
      }
      if (!classification) {
        throw new InvoiceError(
          "MISSING_TAX_CLASSIFICATION",
          `Tax classification missing for medicine #${item.medicineId} (${item.medicineName}) — invoice cannot be created`,
        );
      }

      engineInputs.push({
        price: item.unitPrice.toString(),
        quantity: item.quantity,
        taxMode,
        taxability: classification.taxability,
        gstRate: classification.gstRate?.toString() ?? null,
        cessRate: classification.cessRate?.toString() ?? null,
        sellerStateCode: snapshot.sellerStateCode,
        placeOfSupplyStateCode: snapshot.placeOfSupplyStateCode,
      });
      sources.push({
        orderItem: item,
        taxability: classification.taxability,
        hsnCode: classification.hsnCode,
      });
    }

    // ---- 5. The pure GST engine — the single source of tax truth ----
    let doc: GstDocumentResult;
    try {
      doc = calculateGstDocument(engineInputs);
    } catch (err) {
      // Controlled domain error — the invoice is simply never created and
      // never falls back to a default rate/state/mode.
      if (err instanceof GstValidationError) {
        throw err;
      }
      throw err;
    }

    // ---- 6. Server-side number allocation (FY sequence + format) ----
    const invoiceDate = new Date();
    const financialYear = financialYearFor(invoiceDate);
    const { lastSequence: sequence } = await this.allocateSequence(tx, financialYear);
    const invoiceNumber = formatInvoiceNumber(financialYear, sequence);

    try {
      const created = await tx.invoice.create({
        data: {
          orderId: order.id,
          invoiceNumber,
          financialYear,
          invoiceDate,
          taxMode,
          currency: order.payment?.currency ?? "INR",
          paymentId: order.payment?.id ?? null,

          sellerLegalName: snapshot.sellerLegalName,
          sellerTradeName: snapshot.sellerTradeName,
          sellerGstin: snapshot.sellerGstin,
          sellerPan: snapshot.sellerPan,
          sellerAddressLine1: snapshot.sellerAddressLine1,
          sellerAddressLine2: snapshot.sellerAddressLine2,
          sellerCity: snapshot.sellerCity,
          sellerState: snapshot.sellerState,
          sellerStateCode: snapshot.sellerStateCode,
          sellerPincode: snapshot.sellerPincode,

          buyerFullName: snapshot.buyerFullName,
          buyerBusinessName: snapshot.buyerBusinessName,
          buyerGstin: snapshot.buyerGstin,
          buyerEmail: snapshot.buyerEmail,
          buyerPhone: snapshot.buyerPhone,
          buyerAddressLine1: snapshot.buyerAddressLine1,
          buyerAddressLine2: snapshot.buyerAddressLine2,
          buyerCity: snapshot.buyerCity,
          buyerState: snapshot.buyerState,
          buyerStateCode: snapshot.buyerStateCode,
          buyerPincode: snapshot.buyerPincode,

          placeOfSupplyState: snapshot.placeOfSupplyState,
          placeOfSupplyStateCode: snapshot.placeOfSupplyStateCode,

          grossAmount: doc.grossAmount.toFixed(2),
          taxableAmount: doc.taxableAmount.toFixed(2),
          cgstAmount: doc.cgst.toFixed(2),
          sgstAmount: doc.sgst.toFixed(2),
          igstAmount: doc.igst.toFixed(2),
          cessAmount: doc.cess.toFixed(2),
          totalTax: doc.gst.plus(doc.cess).toFixed(2),
          totalAmount: doc.lineTotal.toFixed(2),

          items: {
            create: sources.map((source, i) => {
              const line = doc.lines[i];
              return {
                medicineId: source.orderItem.medicineId,
                medicineName: source.orderItem.medicineName,
                manufacturerName: source.orderItem.manufacturerName,
                packSize: source.orderItem.packSize,
                hsnCode: source.hsnCode,
                quantity: source.orderItem.quantity,
                unitPrice: source.orderItem.unitPrice,
                taxability: source.taxability,
                gstRate: line.gstRate ? line.gstRate.toFixed(2) : null,
                cessRate: line.cessRate ? line.cessRate.toFixed(2) : null,
                taxableAmount: line.taxableAmount.toFixed(2),
                cgstAmount: line.cgst.toFixed(2),
                sgstAmount: line.sgst.toFixed(2),
                igstAmount: line.igst.toFixed(2),
                cessAmount: line.cess.toFixed(2),
                totalTax: line.gst.plus(line.cess).toFixed(2),
                lineTotal: line.lineTotal.toFixed(2),
              };
            }),
          },
        },
        include: { items: { orderBy: { id: "asc" } } },
      });

      // The committed invoice is returned to createInvoiceForOrder, which
      // dispatches BILL_READY only AFTER this transaction commits (and only when
      // this call actually created the row) — never here, inside the tx.
      return { invoice: created, created: true };
    } catch (err) {
      // A concurrent duplicate for the same order lost the race — return the
      // winner's frozen invoice unchanged (idempotency under concurrency).
      if (isUniqueViolation(err)) {
        const winner = await tx.invoice.findUnique({
          where: { orderId: order.id },
          include: { items: { orderBy: { id: "asc" } } },
        });
        if (winner) return { invoice: winner, created: false };
      }
      throw err;
    }
  }

  /**
   * Allocate the next invoice sequence for a financial year — an ATOMIC
   * upsert increment under the unique financial_year key (DB-backed, so two
   * concurrent creations can never mint the same number). A rolled-back
   * transaction rolls its allocation back with it.
   */
  private allocateSequence(tx: Tx, financialYear: string): Promise<{ lastSequence: number }> {
    return tx.invoiceNumberCounter.upsert({
      where: { financialYear },
      update: { lastSequence: { increment: 1 } },
      create: { financialYear, lastSequence: 1 },
      select: { lastSequence: true },
    });
  }

  /**
   * GET /api/invoices — the STAFF/ADMIN invoice register (Phase 5.11).
   *
   * Server-side paginated list of the FROZEN stored invoices with safe filters
   * (invoice number, order id, buyer email, date range) applied purely as Prisma
   * `where` conditions over stored columns — nothing is recalculated and no
   * free-text/SQL reaches the database. Register rows are a safe subset: no
   * line items, no credentials, nothing that references live profiles after
   * creation. Filtering never uses `orderBy`/contains on sensitive columns and
   * amounts are returned as fixed-2 strings.
   */
  async findAllRegister(query: QueryInvoicesDto) {
    const {
      page = 1,
      pageSize = 20,
      invoiceNumber,
      orderId,
      customerEmail,
      fromDate,
      toDate,
    } = query;

    const where: Prisma.InvoiceWhereInput = {};
    if (invoiceNumber && invoiceNumber.trim().length > 0) {
      where.invoiceNumber = { contains: invoiceNumber, mode: "insensitive" };
    }
    if (orderId) where.orderId = orderId;
    if (customerEmail && customerEmail.trim().length > 0) {
      where.buyerEmail = { contains: customerEmail, mode: "insensitive" };
    }
    if (fromDate || toDate) {
      const dateRange = businessDayRange(fromDate, toDate);
      if (dateRange) where.invoiceDate = dateRange;
    }

    const [total, rows] = await Promise.all([
      this.prisma.invoice.count({ where }),
      this.prisma.invoice.findMany({
        where,
        orderBy: [{ invoiceDate: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          invoiceNumber: true,
          financialYear: true,
          invoiceDate: true,
          taxMode: true,
          currency: true,
          orderId: true,
          paymentId: true,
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

  /**
   * Read the stored invoice for an order (GET route).
   *
   * CUSTOMER: own order only — a foreign or nonexistent id is the same 404
   * (no existence leak), mirroring OrdersService.findOrder. STAFF/ADMIN: any
   * order's invoice. Returns the FROZEN stored invoice (with items) exactly as
   * created — never recalculated — or null when the order has no invoice yet.
   */
  async findByOrder(orderId: number, user: AuthenticatedUser) {
    if (user.role === Role.CUSTOMER) {
      const order = await this.prisma.order.findFirst({
        where: { id: orderId, userId: user.id },
        select: { id: true },
      });
      if (!order) {
        throw new NotFoundException("Order not found");
      }
      return this.prisma.invoice.findUnique({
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
    return this.prisma.invoice.findUnique({
      where: { orderId: order.id },
      include: { items: { orderBy: { id: "asc" } } },
    });
  }

  /**
   * STAFF/ADMIN read of the frozen stored invoice by its OWN id (register-scoped
   * view + reprint). The invoice belongs to exactly one order forever, so this
   * is a straight read of the stored document with its items — never
   * recalculated, never merged with live data. Unknown id → 404.
   *
   * Authorization is enforced by the controller (STAFF/ADMIN only); unlike the
   * order-scoped read there is no customer ownership branch here because a
   * customer never reaches this route.
   */
  async findById(invoiceId: number) {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: { items: { orderBy: { id: "asc" } } },
    });
    if (!invoice) {
      throw new NotFoundException("Invoice not found");
    }
    return invoice;
  }
}