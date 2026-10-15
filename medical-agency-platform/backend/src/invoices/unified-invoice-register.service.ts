import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { businessDayRange } from "../common/date/business-day";
import {
  QueryUnifiedInvoicesDto,
  UNIFIED_REGISTER_SOURCES,
  UnifiedRegisterSource,
} from "./dto/query-unified-invoices.dto";

/**
 * UnifiedInvoiceRegisterService — GET /api/invoices/unified (Phase 1.2).
 *
 * A STAFF/ADMIN read-only register that presents the three immutable ledgers on
 * ONE timeline:
 *   ONLINE   → frozen `Invoice` (a SALE to a buyer; document date = issue date)
 *   OFFLINE  → `OfflineSale` counter sale (a SALE; document date = recorded time)
 *   PURCHASE → `StockReceipt` supplier bill (a PURCHASE from a supplier)
 *
 * BUYER / SELLER SEMANTICS: online & offline documents are SALES — the business
 * is the SELLER and the counterparty is the BUYER. A purchase is the mirror
 * image — the business is the BUYER and the counterparty is the SUPPLIER. The
 * row makes that explicit via `direction` + `counterpartyRole`, so a UI never
 * has to guess who is who.
 *
 * SAFETY / HONESTY:
 *   - Every source is read with a parameterized Prisma `where` over STORED
 *     columns only — no raw SQL, no recalculation, no live-profile reads.
 *   - The register NEVER invents a value: a null amount stays null (a supplier
 *     bill whose total was never read shows no amount, not ₹0.00).
 *   - Merging happens in memory over a BOUNDED slice: each ledger contributes at
 *     most `page * pageSize` newest rows, which is sufficient to place the
 *     requested page correctly, so a large ledger never streams in full.
 */
export interface UnifiedRegisterRow {
  source: UnifiedRegisterSource;
  direction: "SALE" | "PURCHASE";
  counterpartyRole: "BUYER" | "SUPPLIER";
  id: number;
  documentNumber: string;
  documentDate: string;
  counterparty: {
    name: string | null;
    email: string | null;
    phone: string | null;
    gstin: string | null;
  };
  amount: string | null;
  currency: string;
  status: string;
}

interface SourceResult {
  total: number;
  rows: UnifiedRegisterRow[];
}

interface FetchContext {
  search?: string;
  dateRange?: { gte?: Date; lte?: Date };
  take: number;
}

function compareRows(a: UnifiedRegisterRow, b: UnifiedRegisterRow): number {
  const byDate = new Date(b.documentDate).getTime() - new Date(a.documentDate).getTime();
  if (byDate !== 0) return byDate;
  const bySource = a.source.localeCompare(b.source);
  if (bySource !== 0) return bySource;
  return b.id - a.id;
}

@Injectable()
export class UnifiedInvoiceRegisterService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: QueryUnifiedInvoicesDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const sources: UnifiedRegisterSource[] = query.source
      ? [query.source]
      : [...UNIFIED_REGISTER_SOURCES];

    const context: FetchContext = {
      search: query.search?.trim() || undefined,
      dateRange: this.dateRange(query.fromDate, query.toDate),
      // Only the first `page * pageSize` newest rows per ledger can appear on or
      // before the requested page, so this bounds the merge without changing it.
      take: page * pageSize,
    };

    const results = await Promise.all(
      sources.map((source) => this.fetchSource(source, context)),
    );

    const merged = results.flatMap((result) => result.rows).sort(compareRows);
    const total = results.reduce((sum, result) => sum + result.total, 0);
    const data = merged.slice((page - 1) * pageSize, page * pageSize);
    const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);

    return { data, meta: { page, pageSize, total, totalPages } };
  }

  private fetchSource(source: UnifiedRegisterSource, ctx: FetchContext): Promise<SourceResult> {
    if (source === "ONLINE") return this.fetchOnline(ctx);
    if (source === "OFFLINE") return this.fetchOffline(ctx);
    return this.fetchPurchase(ctx);
  }

  private async fetchOnline(ctx: FetchContext): Promise<SourceResult> {
    const where: Prisma.InvoiceWhereInput = {};
    if (ctx.search) {
      where.OR = [
        { invoiceNumber: { contains: ctx.search, mode: "insensitive" } },
        { buyerFullName: { contains: ctx.search, mode: "insensitive" } },
        { buyerBusinessName: { contains: ctx.search, mode: "insensitive" } },
        { buyerEmail: { contains: ctx.search, mode: "insensitive" } },
        { buyerPhone: { contains: ctx.search, mode: "insensitive" } },
        { buyerGstin: { contains: ctx.search, mode: "insensitive" } },
      ];
    }
    if (ctx.dateRange) where.invoiceDate = ctx.dateRange;

    const [total, rows] = await Promise.all([
      this.prisma.invoice.count({ where }),
      this.prisma.invoice.findMany({
        where,
        orderBy: [{ invoiceDate: "desc" }, { id: "desc" }],
        take: ctx.take,
        select: {
          id: true,
          invoiceNumber: true,
          invoiceDate: true,
          currency: true,
          buyerFullName: true,
          buyerBusinessName: true,
          buyerEmail: true,
          buyerPhone: true,
          buyerGstin: true,
          totalAmount: true,
        },
      }),
    ]);

    return {
      total,
      rows: rows.map((row) => ({
        source: "ONLINE" as const,
        direction: "SALE" as const,
        counterpartyRole: "BUYER" as const,
        id: row.id,
        documentNumber: row.invoiceNumber,
        documentDate: row.invoiceDate.toISOString(),
        counterparty: {
          name: row.buyerBusinessName ?? row.buyerFullName,
          email: row.buyerEmail,
          phone: row.buyerPhone,
          gstin: row.buyerGstin,
        },
        amount: row.totalAmount.toFixed(2),
        currency: row.currency,
        status: "ISSUED",
      })),
    };
  }

  private async fetchOffline(ctx: FetchContext): Promise<SourceResult> {
    const where: Prisma.OfflineSaleWhereInput = {};
    if (ctx.search) {
      where.OR = [
        { referenceNumber: { contains: ctx.search, mode: "insensitive" } },
        { customerName: { contains: ctx.search, mode: "insensitive" } },
        { customerPhone: { contains: ctx.search, mode: "insensitive" } },
        { customerEmail: { contains: ctx.search, mode: "insensitive" } },
      ];
    }
    if (ctx.dateRange) where.createdAt = ctx.dateRange;

    const [total, rows] = await Promise.all([
      this.prisma.offlineSale.count({ where }),
      this.prisma.offlineSale.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: ctx.take,
        select: {
          id: true,
          referenceNumber: true,
          status: true,
          customerName: true,
          customerPhone: true,
          customerEmail: true,
          grandTotal: true,
          createdAt: true,
        },
      }),
    ]);

    return {
      total,
      rows: rows.map((row) => ({
        source: "OFFLINE" as const,
        direction: "SALE" as const,
        counterpartyRole: "BUYER" as const,
        id: row.id,
        documentNumber: row.referenceNumber,
        documentDate: row.createdAt.toISOString(),
        counterparty: {
          name: row.customerName,
          email: row.customerEmail,
          phone: row.customerPhone,
          gstin: null,
        },
        amount: row.grandTotal.toFixed(2),
        currency: "INR",
        status: row.status,
      })),
    };
  }

  private async fetchPurchase(ctx: FetchContext): Promise<SourceResult> {
    const where: Prisma.StockReceiptWhereInput = {};
    const and: Prisma.StockReceiptWhereInput[] = [];

    if (ctx.search) {
      and.push({
        OR: [
          { receiptNumber: { contains: ctx.search, mode: "insensitive" } },
          { invoiceNumber: { contains: ctx.search, mode: "insensitive" } },
          { supplierName: { contains: ctx.search, mode: "insensitive" } },
          { supplierGstin: { contains: ctx.search, mode: "insensitive" } },
        ],
      });
    }
    if (ctx.dateRange) {
      // A bill's business date is its invoice date when known, otherwise the
      // recorded time — the same value the row displays, so the range filter and
      // the shown date never disagree.
      and.push({
        OR: [
          { invoiceDate: ctx.dateRange },
          { invoiceDate: null, createdAt: ctx.dateRange },
        ],
      });
    }
    if (and.length > 0) where.AND = and;

    const [total, rows] = await Promise.all([
      this.prisma.stockReceipt.count({ where }),
      this.prisma.stockReceipt.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: ctx.take,
        select: {
          id: true,
          receiptNumber: true,
          status: true,
          supplierName: true,
          supplierGstin: true,
          invoiceNumber: true,
          invoiceDate: true,
          grandTotal: true,
          createdAt: true,
        },
      }),
    ]);

    return {
      total,
      rows: rows.map((row) => ({
        source: "PURCHASE" as const,
        direction: "PURCHASE" as const,
        counterpartyRole: "SUPPLIER" as const,
        id: row.id,
        documentNumber: row.receiptNumber,
        documentDate: (row.invoiceDate ?? row.createdAt).toISOString(),
        counterparty: {
          name: row.supplierName,
          email: null,
          phone: null,
          gstin: row.supplierGstin,
        },
        amount: row.grandTotal ? row.grandTotal.toFixed(2) : null,
        currency: "INR",
        status: row.status,
      })),
    };
  }

  private dateRange(from?: string, to?: string): { gte?: Date; lte?: Date } | undefined {
    return businessDayRange(from, to);
  }
}
