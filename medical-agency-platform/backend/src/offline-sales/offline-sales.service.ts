import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { MovementSource, OfflineSaleStatus, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { businessDayRange } from "../common/date/business-day";
import {
  BatchUnavailableError,
  InsufficientStockError,
  StockAllocationService,
  StockDemand,
} from "../inventory/stock-allocation.service";
import { CreateOfflineSaleDto } from "./dto/create-offline-sale.dto";
import { QueryOfflineSalesDto } from "./dto/query-offline-sales.dto";
import { financialYearFor, formatOfflineSaleNumber } from "./offline-sale-numbering";

export interface AuthenticatedActor {
  id: number;
  email: string;
}

@Injectable()
export class OfflineSalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly allocation: StockAllocationService,
  ) {}

  // =========================================================================
  // POST /api/offline-sales
  // =========================================================================

  /**
   * Record a counter sale.
   *
   * The whole thing is ONE database transaction, in this order:
   *   1. reserve the next reference number (atomic upsert)
   *   2. read and lock the batches the lines will draw from
   *   3. prove the WHOLE sale is satisfiable, or roll back entirely
   *   4. write the OfflineSale + one OfflineSaleItem per (line, batch)
   *   5. write the OUTWARD movements and decrement the live balance
   *
   * There is no separate "available" number anywhere. `InventoryBatch.quantity`
   * is read under a row lock, decremented in the same transaction, and is what
   * the customer shop then reads — so a counter sale and a website order
   * compete for exactly the same units, and one of them will lose the race
   * rather than both succeeding.
   */
  async create(dto: CreateOfflineSaleDto, actor: AuthenticatedActor) {
    // One line per medicine. Two lines for the same product would have to be
    // reconciled against a single pool of stock and a single price, and a
    // second line is either a mis-key or an attempt to sell the same product
    // twice at a chosen price. Neither belongs in a sale.
    this.assertOneLinePerMedicine(dto);

    // Validate the medicines and price the lines BEFORE opening the
    // transaction, so a typo in a product id cannot hold locks open.
    const medicineIds = [...new Set(dto.items.map((i) => i.medicineId))];
    const medicines = await this.prisma.medicine.findMany({
      where: { id: { in: medicineIds } },
      select: { id: true, name: true, manufacturer: { select: { name: true } }, packSizeRaw: true },
    });
    const byId = new Map(medicines.map((m) => [m.id, m]));
    for (const id of medicineIds) {
      if (!byId.has(id)) throw new NotFoundException(`Medicine with id ${id} not found`);
    }

    // Money is checked before any stock is touched: a discount larger than the
    // sale is a keying error, and rejecting it while holding batch row locks
    // would be a needless way to stall the counter.
    const subtotal = dto.items.reduce(
      (acc, item) => acc.add(new Prisma.Decimal(item.unitPrice).mul(item.quantity)),
      new Prisma.Decimal(0),
    );
    const discountTotal = new Prisma.Decimal(dto.discountTotal ?? 0);
    if (discountTotal.lt(0)) {
      throw new BadRequestException("Discount cannot be negative");
    }
    if (discountTotal.gt(subtotal)) {
      throw new BadRequestException(
        `Discount ${discountTotal.toString()} cannot exceed the sale total ${subtotal.toString()}`,
      );
    }
    const grandTotal = subtotal.minus(discountTotal);

    return this.prisma.$transaction(async (tx) => {
      const { referenceNumber, financialYear } = await this.nextReferenceNumber(tx);

      const demands: StockDemand[] = dto.items.map((item) => {
        const medicine = byId.get(item.medicineId)!;
        return {
          medicineId: item.medicineId,
          medicineName: medicine.name,
          quantity: item.quantity,
          inventoryBatchId: item.inventoryBatchId ?? null,
        };
      });

      // A named batch must actually belong to the medicine being sold. Checked
      // up front so a mismatch is a clear 400, not a confusing shortage; the
      // allocator re-checks the same thing under the batch's row lock.
      await this.assertBatchesMatchMedicines(tx, demands);

      let outcomes;
      try {
        outcomes = await this.allocation.consume(tx, demands, {
          source: MovementSource.OFFLINE_SALE,
          referenceNumber,
          performedBy: actor.email,
          performedByUserId: actor.id,
          notes: `Counter sale ${referenceNumber}`,
        });
      } catch (error) {
        if (error instanceof InsufficientStockError) {
          // The owner's exact wording, with the live figure behind it.
          throw new BadRequestException(
            `Cannot record this sale. ${error.message} ` +
              `Requested ${error.requested}, available ${error.available}.`,
          );
        }
        if (error instanceof BatchUnavailableError) {
          throw new BadRequestException(error.message);
        }
        throw error;
      }

      const lines = this.buildLines(dto, outcomes, byId);

      const sale = await tx.offlineSale.create({
        data: {
          referenceNumber,
          financialYear,
          status: OfflineSaleStatus.RECORDED,
          customerName: dto.customerName?.trim() || null,
          customerPhone: dto.customerPhone?.trim() || null,
          customerEmail: dto.customerEmail?.trim() || null,
          notes: dto.notes?.trim() || null,
          subtotal,
          discountTotal,
          grandTotal,
          recordedById: actor.id,
          recordedByEmail: actor.email,
          items: {
            create: lines.map((line) => ({
              lineNumber: line.lineNumber,
              medicineId: line.medicineId,
              inventoryBatchId: line.inventoryBatchId,
              batchNumber: line.batchNumber,
              expiryDate: line.expiryDate,
              medicineName: line.medicineName,
              manufacturerName: line.manufacturerName,
              packSize: line.packSize,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              lineTotal: line.lineTotal,
              quantityBefore: line.quantityBefore,
              quantityAfter: line.quantityAfter,
            })),
          },
        },
        include: { items: true },
      });

      return this.format(sale);
    });
  }

  // =========================================================================
  // POST /api/offline-sales/:id/void
  // =========================================================================

  /**
   * Void a recorded counter sale, returning the units to the EXACT batches they
   * left. ADMIN only.
   *
   * A counter sale is a real stock movement the moment it is keyed in, so a
   * mis-key needs a reversal, not an edit. Editing in place would rewrite
   * history; the ledger here only ever appends, and the reversal is written
   * against the original OUTWARD movements.
   */
  async void(id: number, actor: AuthenticatedActor, reason: string | undefined) {
    return this.prisma.$transaction(async (tx) => {
      // Lock the sale row so two admins cannot both void it.
      const rows = await tx.$queryRaw<
        Array<{ id: number; status: OfflineSaleStatus; reference_number: string }>
      >`
        SELECT id, status, reference_number FROM offline_sales WHERE id = ${id} FOR UPDATE
      `;
      if (rows.length === 0) throw new NotFoundException(`Counter sale #${id} not found`);
      if (rows[0].status === OfflineSaleStatus.VOID) {
        throw new ConflictException(`Counter sale #${id} has already been voided`);
      }
      const referenceNumber = rows[0].reference_number;

      // Reverse from the sale's OWN outbound movements, so the units go back
      // to the exact boxes they left. The reversal is stamped with its own
      // reference so it can never be mistaken for, or re-reversed by, a
      // second look at the original sale.
      let restored: number;
      let batches: number;
      try {
        ({ restored, batches } = await this.allocation.restoreFromReference(
          tx,
          referenceNumber,
          {
            source: MovementSource.OFFLINE_SALE_VOID,
            referenceNumber: `${referenceNumber}-VOID`,
            performedBy: actor.email,
            performedByUserId: actor.id,
            notes: `Voided counter sale ${referenceNumber}`,
          },
        ));
      } catch (error) {
        if (error instanceof BatchUnavailableError) {
          throw new ConflictException(error.message);
        }
        throw error;
      }
      if (restored === 0) {
        throw new ConflictException(
          `Counter sale ${referenceNumber} has no stock movements to reverse`,
        );
      }

      const updated = await tx.offlineSale.update({
        where: { id },
        data: {
          status: OfflineSaleStatus.VOID,
          voidedAt: new Date(),
          voidedById: actor.id,
          voidedByEmail: actor.email,
          voidReason: reason?.trim() || null,
        },
        include: { items: true, recordedByUser: { select: { fullName: true } } },
      });

      return { sale: this.format(updated), restored, batches };
    });
  }

  // =========================================================================
  // Reads
  // =========================================================================

  async findAll(query: QueryOfflineSalesDto) {
    const page = query.page ?? 1;
    const pageSize = Math.min(Math.max(query.pageSize ?? 25, 1), 200);

    const where: Prisma.OfflineSaleWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.from || query.to) {
      const createdRange = businessDayRange(query.from, query.to);
      if (createdRange) where.createdAt = createdRange;
    }
    if (query.search) {
      const like = { contains: query.search, mode: "insensitive" as const };
      where.OR = [
        { referenceNumber: like },
        { customerName: like },
        { customerPhone: like },
        { customerEmail: like },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.offlineSale.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { items: true, recordedByUser: { select: { fullName: true } } },
      }),
      this.prisma.offlineSale.count({ where }),
    ]);

    return {
      data: data.map((sale) => this.format(sale)),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  async findOne(id: number) {
    const sale = await this.prisma.offlineSale.findUnique({
      where: { id },
      include: { items: true, recordedByUser: { select: { fullName: true } } },
    });
    if (!sale) throw new NotFoundException(`Counter sale #${id} not found`);
    return this.format(sale);
  }

  // =========================================================================
  // Internals
  // =========================================================================

  /**
   * Atomic per-financial-year sequence. Never MAX+1, never a timestamp, never
   * client-supplied: two clerks hitting save at the same instant get two
   * different numbers or one of them retries.
   */
  private async nextReferenceNumber(tx: Prisma.TransactionClient) {
    const financialYear = financialYearFor(new Date());
    const { lastSequence } = await tx.offlineSaleSequence.upsert({
      where: { financialYear },
      create: { financialYear, lastSequence: 1 },
      update: { lastSequence: { increment: 1 } },
      select: { lastSequence: true },
    });
    return {
      referenceNumber: formatOfflineSaleNumber(financialYear, lastSequence),
      financialYear,
    };
  }

  private assertOneLinePerMedicine(dto: CreateOfflineSaleDto) {
    const seen = new Set<number>();
    for (const item of dto.items) {
      if (seen.has(item.medicineId)) {
        throw new BadRequestException(
          `Medicine ${item.medicineId} appears on more than one line. ` +
            "Combine the quantities into a single line.",
        );
      }
      seen.add(item.medicineId);
    }
  }

  private async assertBatchesMatchMedicines(
    tx: Prisma.TransactionClient,
    demands: StockDemand[],
  ) {
    const named = demands.filter((d) => d.inventoryBatchId != null);
    if (named.length === 0) return;
    const ids = named.map((d) => d.inventoryBatchId!);
    const batches = await tx.inventoryBatch.findMany({
      where: { id: { in: ids } },
      select: { id: true, medicineId: true },
    });
    const byId = new Map(batches.map((b) => [b.id, b.medicineId]));
    for (const demand of named) {
      const actual = byId.get(demand.inventoryBatchId!);
      if (actual == null) {
        throw new BadRequestException(`Batch #${demand.inventoryBatchId} not found`);
      }
      if (actual !== demand.medicineId) {
        throw new BadRequestException(
          `Batch #${demand.inventoryBatchId} does not belong to ${demand.medicineName}`,
        );
      }
    }
  }

  /**
   * Flatten the per-medicine allocation into one row per (requested line,
   * batch). FEFO can split one requested line across several expiry buckets,
   * and each of those units genuinely came out of a different box, so the
   * audit trail has to say so.
   */
  private buildLines(
    dto: CreateOfflineSaleDto,
    outcomes: Array<{ medicineId: number; allocations: Array<{
      inventoryBatchId: number;
      batchNumber: string | null;
      expiryDate: Date | null;
      take: number;
      quantityBefore: number;
      quantityAfter: number;
    }> }>,
    byId: Map<number, { id: number; name: string; manufacturer: { name: string }; packSizeRaw: string }>,
  ) {
    const byMedicine = new Map(outcomes.map((o) => [o.medicineId, o.allocations]));
    const lines: Array<{
      lineNumber: number;
      medicineId: number;
      inventoryBatchId: number;
      batchNumber: string | null;
      expiryDate: Date | null;
      medicineName: string;
      manufacturerName: string;
      packSize: string | null;
      quantity: number;
      unitPrice: Prisma.Decimal;
      lineTotal: Prisma.Decimal;
      quantityBefore: number;
      quantityAfter: number;
    }> = [];
    let lineNumber = 0;

    for (const item of dto.items) {
      const medicine = byId.get(item.medicineId)!;
      const unitPrice = new Prisma.Decimal(item.unitPrice);
      // If the client named a batch, only that one row exists; otherwise the
      // FEFO split produces one row per contributing batch.
      const allocations =
        item.inventoryBatchId != null
          ? (byMedicine.get(item.medicineId) ?? []).filter(
              (a) => a.inventoryBatchId === item.inventoryBatchId,
            )
          : byMedicine.get(item.medicineId) ?? [];

      for (const allocation of allocations) {
        lineNumber += 1;
        lines.push({
          lineNumber,
          medicineId: item.medicineId,
          inventoryBatchId: allocation.inventoryBatchId,
          batchNumber: allocation.batchNumber,
          expiryDate: allocation.expiryDate,
          medicineName: medicine.name,
          manufacturerName: medicine.manufacturer.name,
          packSize: medicine.packSizeRaw,
          quantity: allocation.take,
          unitPrice,
          lineTotal: unitPrice.mul(allocation.take),
          quantityBefore: allocation.quantityBefore,
          quantityAfter: allocation.quantityAfter,
        });
      }
    }
    return lines;
  }

  private format(
    sale: {
      id: number;
      referenceNumber: string;
      status: OfflineSaleStatus;
      financialYear: string;
      customerName: string | null;
      customerPhone: string | null;
      customerEmail: string | null;
      notes: string | null;
      subtotal: Prisma.Decimal;
      discountTotal: Prisma.Decimal;
      grandTotal: Prisma.Decimal;
      recordedById: number;
      recordedByEmail: string;
      createdAt: Date;
      voidedAt: Date | null;
      voidedByEmail: string | null;
      voidReason: string | null;
      items: Array<{
        lineNumber: number;
        medicineId: number;
        inventoryBatchId: number;
        batchNumber: string | null;
        expiryDate: Date | null;
        medicineName: string;
        manufacturerName: string;
        packSize: string | null;
        quantity: number;
        unitPrice: Prisma.Decimal;
        lineTotal: Prisma.Decimal;
        quantityBefore: number | null;
        quantityAfter: number | null;
      }>;
      recordedByUser?: { fullName: string } | null;
    },
  ) {
    return {
      id: sale.id,
      referenceNumber: sale.referenceNumber,
      status: sale.status,
      financialYear: sale.financialYear,
      customer: {
        name: sale.customerName,
        phone: sale.customerPhone,
        email: sale.customerEmail,
      },
      notes: sale.notes,
      totals: {
        subtotal: Number(sale.subtotal),
        discountTotal: Number(sale.discountTotal),
        grandTotal: Number(sale.grandTotal),
      },
      recordedBy: {
        userId: sale.recordedById,
        email: sale.recordedByEmail,
        name: sale.recordedByUser?.fullName ?? null,
      },
      // Server-generated sale timestamp; never accepted from the client.
      createdAt: sale.createdAt,
      voidedAt: sale.voidedAt,
      voidedByEmail: sale.voidedByEmail,
      voidReason: sale.voidReason,
      items: sale.items
        .slice()
        .sort((a, b) => a.lineNumber - b.lineNumber)
        .map((item) => ({
          lineNumber: item.lineNumber,
          medicineId: item.medicineId,
          medicineName: item.medicineName,
          manufacturerName: item.manufacturerName,
          packSize: item.packSize,
          // Which physical box the units came out of.
          inventoryBatchId: item.inventoryBatchId,
          batchNumber: item.batchNumber,
          expiryDate: item.expiryDate,
          quantity: item.quantity,
          unitPrice: Number(item.unitPrice),
          lineTotal: Number(item.lineTotal),
          // The audit requirement: stock before -> after for this line.
          quantityBefore: item.quantityBefore,
          quantityAfter: item.quantityAfter,
        })),
      lineCount: sale.items.length,
    };
  }
}
