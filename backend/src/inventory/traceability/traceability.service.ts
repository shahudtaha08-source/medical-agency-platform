import { Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, ReceiptStatus } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { QueryTraceabilityDto, MAX_TRACEABILITY_PAGE_SIZE } from "./dto/query-traceability.dto";
import {
  EXPIRY_WARNING_DAYS,
  ORDER_MOVEMENT_PREFIX,
  RECEIPT_MOVEMENT_PREFIX,
  TraceabilityStockStatus,
  daysUntilExpiry,
  reconcile,
  stockStatusFor,
} from "./traceability-rules";

/**
 * ADMIN-only supplier traceability and batch stock ledger.
 *
 * DESIGN NOTE — why this is one report query rather than N includes:
 *
 * A traceability row has to answer, in a single glance: who supplied this
 * batch, on which invoice, how much arrived (free goods included), how much
 * has been sold, and what is left. Those numbers live in two different tables
 * (`inventory_batches` and `stock_movements`) and the split between "sold" and
 * "other stock-out" is decided by `stock_movements.reference_number`.
 *
 * Expressing that with the query builder would mean one `groupBy` per bucket
 * plus a per-batch include for the receipt — i.e. the exact N+1 pattern this
 * screen must not have once there are millions of movements. So the list is a
 * single parameterized report query with a LATERAL aggregate that touches only
 * the batches on the requested page, and a second query for their receipt
 * provenance. That is a CONSTANT two round trips regardless of page size.
 *
 * Nothing is user-interpolated into SQL: every value goes through
 * `Prisma.sql`'s bound parameters.
 */
@Injectable()
export class TraceabilityService {
  constructor(private readonly prisma: PrismaService) {}

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  /** `StockReceipt.createdAt` is written once, by the server, when the bill is
   *  first stored — for an upload that is the scan time, and for a manual
   *  receipt it is the typing time. Exposed to the UI as `uploadedAt`. */
  private static readonly DAY_MS = 86_400_000;

  private clampPageSize(pageSize: number | undefined): number {
    return Math.min(Math.max(pageSize ?? 25, 1), MAX_TRACEABILITY_PAGE_SIZE);
  }

  private today(now: Date): Date {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d;
  }

  /** Shared FROM/JOIN so the count query and the page query can never disagree
   *  about which rows are in scope. The manufacturer join is UNCONDITIONAL
   *  because `COLUMNS` always projects `mf.name`: making it conditional on
   *  `search` produced SQL that referenced a table it had not joined. */
  private static readonly FROM = Prisma.sql`
    FROM inventory_batches b
    JOIN medicines m ON m.id = b.medicine_id
    LEFT JOIN manufacturers mf ON mf.id = m.manufacturer_id
    LEFT JOIN suppliers s ON s.id = b.supplier_id
  `;

  private static readonly MOVE_TOTALS = Prisma.sql`
    COALESCE(mv.bill_received, 0)  AS bill_received,
    COALESCE(mv.other_received, 0) AS other_received,
    COALESCE(mv.sold, 0)           AS sold,
    COALESCE(mv.sold_online, 0)    AS sold_online,
    COALESCE(mv.sold_offline, 0)   AS sold_offline,
    COALESCE(mv.other_sold, 0)     AS other_sold
  `;

  /**
   * Aggregate one page's batches. The LATERAL sub-select is correlated on
   * `inventory_batch_id`, so it uses the composite index and only sums the
   * movements of the rows actually being returned.
   *
   * Bucket rules:
   *   billReceived  INWARD  posted by an approved supplier bill (SR/...)
   *   otherReceived INWARD  without a receipt reference, plus positive ADJUSTMENT
   *   sold          OUTWARD classified as a sale, whether from the website or
   *                 the counter — this is what "sold" means to the owner
   *   soldOnline    the ONLINE_SALE part of `sold`
   *   soldOffline   the OFFLINE_SALE part of `sold`
   *   otherSold     any other OUTWARD, plus negative ADJUSTMENT
   *
   * A movement counts as a sale when its `source` says so. The reference-prefix
   * test is kept ONLY as a fallback for rows written before `source` existed
   * (they were backfilled, so it should match nothing new).
   */
  private static readonly LATERAL_TOTALS = Prisma.sql`
    LEFT JOIN LATERAL (
      SELECT
        COALESCE(SUM(CASE WHEN mv.type = 'INWARD'
                           AND mv.reference_number LIKE ${RECEIPT_MOVEMENT_PREFIX + '%'}
                          THEN mv.delta END), 0) AS bill_received,
        COALESCE(SUM(CASE WHEN mv.type = 'INWARD'
                           AND (mv.reference_number IS NULL
                                OR mv.reference_number NOT LIKE ${RECEIPT_MOVEMENT_PREFIX + '%'})
                          THEN mv.delta END), 0)
        + COALESCE(SUM(CASE WHEN mv.type = 'ADJUSTMENT' AND mv.delta > 0
                             THEN mv.delta END), 0)  AS other_received,
        COALESCE(SUM(CASE WHEN mv.type = 'OUTWARD'
                           AND (COALESCE(mv.source IN ('ONLINE_SALE', 'OFFLINE_SALE'), false)
                                OR (mv.source IS NULL
                                    AND COALESCE(mv.reference_number, '') LIKE ${ORDER_MOVEMENT_PREFIX + '%'}))
                          THEN -mv.delta END), 0) AS sold,
        COALESCE(SUM(CASE WHEN mv.type = 'OUTWARD' AND mv.source = 'ONLINE_SALE'
                          THEN -mv.delta END), 0) AS sold_online,
        COALESCE(SUM(CASE WHEN mv.type = 'OUTWARD' AND mv.source = 'OFFLINE_SALE'
                          THEN -mv.delta END), 0) AS sold_offline,
        COALESCE(SUM(CASE WHEN mv.type = 'OUTWARD'
                           AND NOT (COALESCE(mv.source IN ('ONLINE_SALE', 'OFFLINE_SALE'), false)
                                    OR (mv.source IS NULL
                                        AND COALESCE(mv.reference_number, '') LIKE ${ORDER_MOVEMENT_PREFIX + '%'}))
                          THEN -mv.delta END), 0)
        + COALESCE(SUM(CASE WHEN mv.type = 'ADJUSTMENT' AND mv.delta < 0
                             THEN -mv.delta END), 0) AS other_sold
      FROM stock_movements mv
      WHERE mv.inventory_batch_id = b.id
    ) mv ON TRUE
  `;

  /**
   * Build the WHERE fragment shared by the page query and the count query.
   *
   * The status filter is translated here rather than in JavaScript because
   * `LOW_STOCK` is a COLUMN-TO-COLUMN test (`quantity <=
   * minimum_stock_threshold`) that Prisma's `where` cannot express, and
   * because filtering after a page is fetched would silently return the wrong
   * page. The thresholds mirror `stockStatusFor()` exactly, including its
   * precedence of expiry over quantity.
   */
  private buildWhere(q: QueryTraceabilityDto, now: Date): Prisma.Sql {
    const parts: Prisma.Sql[] = [];
    const today = this.today(now);
    const warnEnd = new Date(today.getTime() + EXPIRY_WARNING_DAYS * TraceabilityService.DAY_MS);

    if (q.supplierId != null) parts.push(Prisma.sql`b.supplier_id = ${q.supplierId}`);
    if (q.medicineId != null) parts.push(Prisma.sql`b.medicine_id = ${q.medicineId}`);
    if (q.batchNumber) parts.push(Prisma.sql`b.batch_number ILIKE ${`%${q.batchNumber}%`}`);
    if (q.supplierGstin) parts.push(Prisma.sql`s.gstin ILIKE ${`%${q.supplierGstin}%`}`);

    if (q.invoiceNumber) {
      parts.push(Prisma.sql`
        EXISTS (
          SELECT 1 FROM stock_receipt_items ri
          JOIN stock_receipts r ON r.id = ri.receipt_id
          WHERE ri.inventory_batch_id = b.id
            AND r.status = 'APPROVED'::"ReceiptStatus"
            AND r.invoice_number ILIKE ${`%${q.invoiceNumber}%`}
        )`);
    }

    if (q.search) {
      // A single box across medicine, company, supplier, GSTIN, batch and
      // invoice. `%`/`_` from the user act as wildcards, which is what a search
      // box is expected to do; the whole pattern is still a bound parameter.
      const like = `%${q.search}%`;
      parts.push(Prisma.sql`
        (m.name ILIKE ${like}
          OR COALESCE(mf.name, '') ILIKE ${like}
          OR COALESCE(s.name, '') ILIKE ${like}
          OR COALESCE(s.gstin, '') ILIKE ${like}
          OR b.batch_number ILIKE ${like}
          OR EXISTS (
            SELECT 1 FROM stock_receipt_items ri
            JOIN stock_receipts r ON r.id = ri.receipt_id
            WHERE ri.inventory_batch_id = b.id
              AND r.status = 'APPROVED'::"ReceiptStatus"
              AND (COALESCE(r.invoice_number, '') ILIKE ${like}
                   OR r.receipt_number ILIKE ${like})
          ))`);
      // The company name lives on the manufacturer, so the search needs that
      // join too. Declared here rather than in FROM to keep FROM reusable by
      // the count query via a separate matcher below.
    }

    if (q.receivedFrom) {
      parts.push(Prisma.sql`b.created_at >= ${new Date(q.receivedFrom)}`);
    }
    if (q.receivedTo) {
      const to = new Date(q.receivedTo);
      // A date-only upper bound is inclusive of the whole day.
      to.setHours(23, 59, 59, 999);
      parts.push(Prisma.sql`b.created_at <= ${to}`);
    }

    if (q.expiringWithinDays != null) {
      const end = new Date(today.getTime() + q.expiringWithinDays * TraceabilityService.DAY_MS);
      parts.push(Prisma.sql`
        b.expiry_date >= CAST(${today.toISOString()} AS date)
        AND b.expiry_date <= CAST(${end.toISOString()} AS date)`);
    }

    switch (q.status as TraceabilityStockStatus | undefined) {
      case "EXPIRED":
        parts.push(Prisma.sql`b.expiry_date < CAST(${today.toISOString()} AS date)`);
        break;
      case "EXPIRING_SOON":
        parts.push(Prisma.sql`
          b.expiry_date >= CAST(${today.toISOString()} AS date)
          AND b.expiry_date <= CAST(${warnEnd.toISOString()} AS date)`);
        break;
      case "SOLD_OUT":
        parts.push(Prisma.sql`b.quantity <= 0 AND b.expiry_date > CAST(${warnEnd.toISOString()} AS date)`);
        break;
      case "LOW_STOCK":
        parts.push(Prisma.sql`
          b.quantity > 0
          AND b.quantity <= b.minimum_stock_threshold
          AND b.expiry_date > CAST(${warnEnd.toISOString()} AS date)`);
        break;
      case "IN_STOCK":
        parts.push(Prisma.sql`
          b.quantity > b.minimum_stock_threshold
          AND b.expiry_date > CAST(${warnEnd.toISOString()} AS date)`);
        break;
      default:
        break;
    }

    return parts.length ? Prisma.sql`WHERE ${Prisma.join(parts, " AND ")}` : Prisma.empty;
  }

  /**
   * Kept as a method so both the page query and `findOne` compose FROM through
   * one place. The manufacturer join now lives in FROM itself (it is always
   * needed for `company_name`), so search no longer changes the table set and
   * the count query can never see a different join than its page query.
   */
  private from(_q: QueryTraceabilityDto): Prisma.Sql {
    return TraceabilityService.FROM;
  }

  private static readonly COLUMNS = Prisma.sql`
    b.id, b.batch_number, b.expiry_date, b.quantity, b.minimum_stock_threshold,
    b.purchase_price, b.selling_price, b.supplier_id, b.created_at,
    m.id AS medicine_id, m.name AS medicine_name, m.pack_form, m.pack_size_raw,
    m.ingredient_name, m.strength_value, m.strength_unit, m.is_discontinued,
    COALESCE(mf.name, '') AS company_name,
    s.id AS supplier_id_resolved, s.name AS supplier_name, s.gstin AS supplier_gstin,
    s.contact_person, s.phone, s.email, s.address,
    ${TraceabilityService.MOVE_TOTALS}
  `;

  // -------------------------------------------------------------------------
  // GET /inventory/traceability
  // -------------------------------------------------------------------------

  async findAll(q: QueryTraceabilityDto) {
    const now = new Date();
    const page = q.page ?? 1;
    const pageSize = this.clampPageSize(q.pageSize);
    const where = this.buildWhere(q, now);
    const offset = (page - 1) * pageSize;

    const [rows, total] = await Promise.all([
      this.prisma.$queryRaw<RawBatchRow[]>(Prisma.sql`
        SELECT ${TraceabilityService.COLUMNS}
        ${this.from(q)}
        ${TraceabilityService.LATERAL_TOTALS}
        ${where}
        ORDER BY b.created_at DESC, b.id DESC
        LIMIT ${pageSize} OFFSET ${offset}
      `),
      this.prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
        SELECT COUNT(*)::bigint AS count
        ${this.from(q)}
        ${where}
      `),
    ]);

    const batchIds = rows.map((r) => r.id);
    // Receipt provenance for the whole page in ONE query, then grouped in
    // memory — not a lookup per row.
    const contributions = await this.loadContributions(batchIds);
    const totalCount = Number(total[0]?.count ?? 0n);

    return {
      data: rows.map((row) => this.toLedgerRow(row, contributions.get(row.id) ?? [], now)),
      meta: {
        page,
        pageSize,
        total: totalCount,
        totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
      },
    };
  }

  // -------------------------------------------------------------------------
  // GET /inventory/traceability/:id
  // -------------------------------------------------------------------------

  async findOne(id: number) {
    const now = new Date();
    const rows = await this.prisma.$queryRaw<RawBatchRow[]>(Prisma.sql`
      SELECT ${TraceabilityService.COLUMNS}
      ${TraceabilityService.FROM}
      ${TraceabilityService.LATERAL_TOTALS}
      WHERE b.id = ${id}
    `);

    const row = rows[0];
    if (!row) throw new NotFoundException(`Inventory batch with id ${id} not found`);

    const contributions = await this.loadContributions([id]);
    const ledger = this.toLedgerRow(row, contributions.get(id) ?? [], now);

    // Who uploaded the bill and who approved it. `uploadedById` is a real FK;
    // `reviewedById`/`decidedById` are plain columns, so names are resolved with
    // ONE batched lookup rather than a join per receipt.
    const receipts = contributions.get(id) ?? [];
    const actorIds = new Set<number>();
    for (const c of receipts) {
      if (c.receipt.uploadedById) actorIds.add(c.receipt.uploadedById);
      if (c.receipt.reviewedById) actorIds.add(c.receipt.reviewedById);
      if (c.receipt.decidedById) actorIds.add(c.receipt.decidedById);
    }
    const actors = await this.loadActorNames([...actorIds]);

    return {
      ...ledger,
      // Every source bill for this batch, oldest first. A batch that was topped
      // up later keeps that later bill visible instead of being overwritten.
      receipts: receipts.map((c) => this.toReceiptProvenance(c, actors)),
    };
  }

  // -------------------------------------------------------------------------
  // GET /inventory/traceability/:id/movements
  // -------------------------------------------------------------------------

  async findMovements(id: number, q: QueryTraceabilityDto) {
    await this.assertBatchExists(id);
    const page = q.page ?? 1;
    const pageSize = this.clampPageSize(q.pageSize);

    const where: Prisma.StockMovementWhereInput = { inventoryBatchId: id };
    if (q.status === "SOLD_OUT" || q.status === "LOW_STOCK" || q.status === "IN_STOCK") {
      // Allow the caller to narrow the timeline to the direction of travel.
      where.type = q.status === "SOLD_OUT" ? "OUTWARD" : "INWARD";
    }

    const [data, total] = await Promise.all([
      this.prisma.stockMovement.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.stockMovement.count({ where }),
    ]);

    return {
      data: data.map((m) => this.toMovementTimelineEntry(m)),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  // -------------------------------------------------------------------------
  // GET /suppliers/:id/receipts
  // -------------------------------------------------------------------------

  async findSupplierReceipts(supplierId: number, q: QueryTraceabilityDto) {
    const supplier = await this.prisma.supplier.findUnique({ where: { id: supplierId } });
    if (!supplier) throw new NotFoundException(`Supplier with id ${supplierId} not found`);

    const page = q.page ?? 1;
    const pageSize = this.clampPageSize(q.pageSize);

    const where: Prisma.StockReceiptWhereInput = { supplierId, status: ReceiptStatus.APPROVED };
    if (q.receivedFrom) where.createdAt = { gte: new Date(q.receivedFrom) };
    if (q.receivedTo) {
      const to = new Date(q.receivedTo);
      to.setHours(23, 59, 59, 999);
      where.createdAt = { ...(where.createdAt as object), lte: to };
    }
    if (q.invoiceNumber) {
      where.invoiceNumber = { contains: q.invoiceNumber, mode: "insensitive" };
    }

    const [data, total] = await Promise.all([
      this.prisma.stockReceipt.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          receiptNumber: true,
          invoiceNumber: true,
          invoiceDate: true,
          createdAt: true,
          inventoryPostedAt: true,
          decidedAt: true,
          decidedById: true,
          decidedByEmail: true,
          uploadedById: true,
          uploadedByEmail: true,
          financialYear: true,
          subtotal: true,
          taxTotal: true,
          grandTotal: true,
          _count: { select: { items: true } },
          items: {
            select: {
              quantity: true,
              freeQuantity: true,
              inventoryBatchId: true,
            },
          },
        },
      }),
      this.prisma.stockReceipt.count({ where }),
    ]);

    const actorIds = new Set<number>();
    for (const r of data) {
      if (r.uploadedById) actorIds.add(r.uploadedById);
      if (r.decidedById) actorIds.add(r.decidedById);
    }
    const actors = await this.loadActorNames([...actorIds]);

    return {
      supplier: {
        id: supplier.id,
        name: supplier.name,
        gstin: supplier.gstin,
        contactPerson: supplier.contactPerson,
        phone: supplier.phone,
        email: supplier.email,
        address: supplier.address,
        createdAt: supplier.createdAt,
      },
      data: data.map((r) => {
        // Free goods are reported alongside paid quantity, never folded into
        // it, so the owner can see the value the supplier gave away.
        const quantity = sum(r.items.map((i) => i.quantity ?? 0));
        const freeQuantity = sum(r.items.map((i) => i.freeQuantity ?? 0));
        const postedLines = r.items.filter((i) => i.inventoryBatchId != null).length;
        return {
          id: r.id,
          receiptNumber: r.receiptNumber,
          invoiceNumber: r.invoiceNumber,
          invoiceDate: r.invoiceDate,
          // `createdAt` is the server-written scan/upload time.
          uploadedAt: r.createdAt,
          uploadedBy: {
            userId: r.uploadedById,
            email: r.uploadedByEmail,
            name: actors.get(r.uploadedById) ?? null,
          },
          approvedAt: r.decidedAt,
          approvedBy: r.decidedAt
            ? { userId: r.decidedById, email: r.decidedByEmail, name: actors.get(r.decidedById ?? -1) ?? null }
            : null,
          inventoryPostedAt: r.inventoryPostedAt,
          financialYear: r.financialYear,
          totals: {
            quantity,
            freeQuantity,
            received: quantity + freeQuantity,
            subtotal: toNumber(r.subtotal),
            taxTotal: toNumber(r.taxTotal),
            grandTotal: toNumber(r.grandTotal),
          },
          lines: r._count.items,
          postedLines,
        };
      }),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private async assertBatchExists(id: number): Promise<void> {
    const exists = await this.prisma.inventoryBatch.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!exists) throw new NotFoundException(`Inventory batch with id ${id} not found`);
  }

  /**
   * Approved receipt lines that posted INTO each batch, grouped by batch.
   *
   * `inventoryBatchId` is written only by the approval transaction, so a row
   * with one set is proof the bill was approved. The APPROVED status filter is
   * still applied as a belt-and-braces guarantee that an unapproved bill can
   * never surface on the traceability screen.
   */
  private async loadContributions(batchIds: number[]): Promise<Map<number, ReceiptContribution[]>> {
    const grouped = new Map<number, ReceiptContribution[]>();
    if (batchIds.length === 0) return grouped;

    const items = await this.prisma.stockReceiptItem.findMany({
      where: {
        inventoryBatchId: { in: batchIds },
        receipt: { status: ReceiptStatus.APPROVED },
      },
      orderBy: { createdAt: "asc" },
      select: {
        inventoryBatchId: true,
        quantity: true,
        freeQuantity: true,
        lineTotal: true,
        purchaseRate: true,
        productName: true,
        batchNumber: true,
        expiryDate: true,
        receipt: {
          select: {
            id: true,
            receiptNumber: true,
            invoiceNumber: true,
            invoiceDate: true,
            createdAt: true,
            inventoryPostedAt: true,
            supplierId: true,
            supplierName: true,
            supplierGstin: true,
            uploadedById: true,
            uploadedByEmail: true,
            reviewedById: true,
            reviewedByEmail: true,
            reviewedAt: true,
            decidedById: true,
            decidedByEmail: true,
            decidedAt: true,
            extractionProvider: true,
            grandTotal: true,
          },
        },
      },
    });

    for (const item of items) {
      const batchId = item.inventoryBatchId!;
      const list = grouped.get(batchId) ?? [];
      list.push(item as ReceiptContribution);
      grouped.set(batchId, list);
    }
    return grouped;
  }

  private async loadActorNames(userIds: number[]): Promise<Map<number, string>> {
    const map = new Map<number, string>();
    if (userIds.length === 0) return map;
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, fullName: true },
    });
    for (const u of users) map.set(u.id, u.fullName);
    return map;
  }

  /** Shape one raw report row into the ledger row the admin screen renders. */
  private toLedgerRow(row: RawBatchRow, contributions: ReceiptContribution[], now: Date) {
    const freeQuantity = sum(contributions.map((c) => c.freeQuantity ?? 0));
    const paidQuantity = sum(contributions.map((c) => c.quantity ?? 0));
    const buckets = {
      billReceived: num(row.bill_received),
      otherReceived: num(row.other_received),
      sold: num(row.sold),
      otherSold: num(row.other_sold),
    };
    const quantities = reconcile(buckets, paidQuantity, freeQuantity, row.quantity, {
      online: num(row.sold_online),
      offline: num(row.sold_offline),
    });
    const first = contributions[0] ?? null;

    return {
      id: row.id,
      batchNumber: row.batch_number,
      expiryDate: row.expiry_date,
      daysToExpiry: daysUntilExpiry(row.expiry_date, now),
      stockStatus: stockStatusFor(
        {
          quantity: row.quantity,
          minimumStockThreshold: row.minimum_stock_threshold,
          expiryDate: row.expiry_date,
        },
        now,
      ),
      minimumStockThreshold: row.minimum_stock_threshold,
      purchasePrice: toNumber(row.purchase_price),
      sellingPrice: toNumber(row.selling_price),
      receivedAt: first?.receipt.inventoryPostedAt ?? first?.receipt.createdAt ?? row.created_at,
      medicine: {
        id: row.medicine_id,
        name: row.medicine_name,
        company: row.company_name || null,
        packForm: row.pack_form,
        packSize: row.pack_size_raw,
        ingredientName: row.ingredient_name,
        strength: row.strength_value != null ? `${row.strength_value} ${row.strength_unit ?? ""}`.trim() : null,
        isDiscontinued: row.is_discontinued,
      },
      supplier: row.supplier_name
        ? {
            id: row.supplier_id_resolved,
            name: row.supplier_name,
            gstin: row.supplier_gstin,
            contactPerson: row.contact_person,
            phone: row.phone,
            email: row.email,
            address: row.address,
          }
        : null,
      quantities: {
        // `received` is the TOTAL that entered stock, read from the INWARD
        // movements, so it already includes free goods: 12 paid + 3 free
        // arrived as one movement of 15. `paidQuantity` and `freeQuantity` are
        // a breakdown of that same total and are never added to it again.
        received: quantities.received,
        paidQuantity: quantities.paidQuantity,
        freeQuantity: quantities.freeQuantity,
        sold: quantities.sold,
        // Where the sold units actually left: the website vs the counter. Both
        // are slices of `sold`, shown side by side rather than added to it.
        soldOnline: quantities.soldOnline,
        soldOffline: quantities.soldOffline,
        otherIn: quantities.otherIn,
        otherOut: quantities.otherOut,
        remaining: quantities.remaining,
        // Non-zero only if the batch row and the movement trail disagree.
        ledgerDrift: quantities.ledgerDrift,
      },
      firstReceipt: first ? this.toReceiptProvenance(first, new Map()) : null,
      // A batch can be topped up by a later bill from the same or another
      // supplier. The ledger shows the originating bill and counts the rest,
      // so provenance is never silently overwritten.
      additionalReceiptCount: Math.max(0, contributions.length - 1),
    };
  }

  private toReceiptProvenance(c: ReceiptContribution, actors: ReadonlyMap<number, string>) {
    return {
      receiptId: c.receipt.id,
      receiptNumber: c.receipt.receiptNumber,
      invoiceNumber: c.receipt.invoiceNumber,
      invoiceDate: c.receipt.invoiceDate,
      // Server-written scan time for this bill.
      uploadedAt: c.receipt.createdAt,
      uploadedBy: {
        userId: c.receipt.uploadedById,
        email: c.receipt.uploadedByEmail,
        name: actors.get(c.receipt.uploadedById) ?? null,
      },
      reviewedBy: c.receipt.reviewedById
        ? {
            userId: c.receipt.reviewedById,
            email: c.receipt.reviewedByEmail,
            name: actors.get(c.receipt.reviewedById) ?? null,
            at: c.receipt.reviewedAt,
          }
        : null,
      approvedBy: c.receipt.decidedById
        ? {
            userId: c.receipt.decidedById,
            email: c.receipt.decidedByEmail,
            name: actors.get(c.receipt.decidedById) ?? null,
            at: c.receipt.decidedAt,
          }
        : null,
      inventoryPostedAt: c.receipt.inventoryPostedAt,
      // The supplier named ON the bill, which can differ from the batch's
      // owning supplier after a cross-supplier top-up. Both are shown rather
      // than reconciled into one lossy value.
      billedSupplier: {
        id: c.receipt.supplierId,
        name: c.receipt.supplierName,
        gstin: c.receipt.supplierGstin,
      },
      extractionProvider: c.receipt.extractionProvider,
      lineQuantity: c.quantity,
      freeQuantity: c.freeQuantity ?? 0,
      lineTotal: toNumber(c.lineTotal),
      purchaseRate: toNumber(c.purchaseRate),
      batchNumberOnBill: c.batchNumber,
      expiryDateOnBill: c.expiryDate,
    };
  }

  private toMovementTimelineEntry(m: {
    id: number;
    type: string;
    source: string | null;
    delta: number;
    quantityBefore: number;
    quantityAfter: number;
    notes: string | null;
    referenceNumber: string | null;
    performedBy: string | null;
    createdAt: Date;
  }) {
    const ref = m.referenceNumber;
    const isReceipt = m.source === "SUPPLIER_RECEIPT" || (!!ref && ref.startsWith(RECEIPT_MOVEMENT_PREFIX));
    const isOrder = m.source === "ONLINE_SALE" || (!!ref && ref.startsWith(ORDER_MOVEMENT_PREFIX));
    const isSale = m.source === "ONLINE_SALE" || m.source === "OFFLINE_SALE" || isOrder;
    // A labelled event is chosen from `source` first — the explicit reason the
    // movement was written — and only falls back to the reference prefix for
    // rows written before `source` existed. That is what stops a manual
    // stock-in being presented as a sale.
    const event =
      m.type === "ADJUSTMENT"
        ? "ADJUSTMENT"
        : m.source === "OFFLINE_SALE_VOID"
          ? "SALE_VOIDED"
          : m.source === "ORDER_CANCELLATION"
            ? "ORDER_CANCELLED"
            : m.type === "INWARD"
              ? isReceipt
                ? "RECEIPT_POSTED"
                : "STOCK_IN"
              : isSale
                ? m.source === "OFFLINE_SALE"
                  ? "SOLD_OFFLINE"
                  : "SOLD_ONLINE"
                : m.type === "OUTWARD"
                  ? "STOCK_OUT"
                  : "MOVEMENT";
    return {
      id: m.id,
      at: m.createdAt,
      source: m.source,
      event,
      direction: m.delta >= 0 ? "IN" : "OUT",
      delta: m.delta,
      magnitude: Math.abs(m.delta),
      quantityBefore: m.quantityBefore,
      quantityAfter: m.quantityAfter,
      referenceNumber: ref,
      referenceLabel: isOrder ? `Sale ${ref?.replace(ORDER_MOVEMENT_PREFIX, "#")}` : ref,
      performedBy: m.performedBy,
      notes: m.notes,
    };
  }
}

// ---------------------------------------------------------------------------
// Row and mapping types
// ---------------------------------------------------------------------------

interface RawBatchRow {
  id: number;
  batch_number: string;
  expiry_date: Date;
  quantity: number;
  minimum_stock_threshold: number;
  purchase_price: Prisma.Decimal | number | string;
  selling_price: Prisma.Decimal | number | string;
  supplier_id: number | null;
  created_at: Date;
  medicine_id: number;
  medicine_name: string;
  pack_form: string | null;
  pack_size_raw: string;
  ingredient_name: string | null;
  strength_value: Prisma.Decimal | number | string | null;
  strength_unit: string | null;
  is_discontinued: boolean;
  company_name: string;
  supplier_id_resolved: number | null;
  supplier_name: string | null;
  supplier_gstin: string | null;
  contact_person: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  bill_received: number | string | bigint;
  other_received: number | string | bigint;
  sold: number | string | bigint;
  sold_online: number | string | bigint;
  sold_offline: number | string | bigint;
  other_sold: number | string | bigint;
}

type ReceiptContribution = {
  quantity: number | null;
  freeQuantity: number | null;
  lineTotal: Prisma.Decimal | number | string | null;
  purchaseRate: Prisma.Decimal | number | string | null;
  productName: string | null;
  batchNumber: string | null;
  expiryDate: Date | null;
  receipt: {
    id: number;
    receiptNumber: string;
    invoiceNumber: string | null;
    invoiceDate: Date | null;
    createdAt: Date;
    inventoryPostedAt: Date | null;
    supplierId: number | null;
    supplierName: string | null;
    supplierGstin: string | null;
    uploadedById: number;
    uploadedByEmail: string;
    reviewedById: number | null;
    reviewedByEmail: string | null;
    reviewedAt: Date | null;
    decidedById: number | null;
    decidedByEmail: string | null;
    decidedAt: Date | null;
    extractionProvider: string | null;
    grandTotal: Prisma.Decimal | number | string | null;
  };
};

const num = (v: number | string | bigint | null | undefined): number => {
  if (v == null) return 0;
  const n = typeof v === "bigint" ? Number(v) : Number(v);
  return Number.isFinite(n) ? n : 0;
};

const toNumber = (v: Prisma.Decimal | number | string | null | undefined): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);
