import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { MovementType } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { StockInDto } from "./dto/stock-in.dto";
import { StockOutDto } from "./dto/stock-out.dto";
import { AdjustStockDto } from "./dto/adjust-stock.dto";
import { QueryMovementsDto } from "./dto/query-movements.dto";

@Injectable()
export class StockMovementsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * INWARD movement: adds quantity to the batch.
   * delta = +quantity (positive, stored as-is).
   */
  async stockIn(
    inventoryBatchId: number,
    dto: StockInDto,
    performedBy: string,
  ) {
    return this.applyMovement({
      inventoryBatchId,
      type: MovementType.INWARD,
      notes: dto.notes ?? null,
      referenceNumber: dto.referenceNumber ?? null,
      performedBy,
      compute: (current) => {
        const delta = dto.quantity; // positive
        return { delta, quantityAfter: current + delta };
      },
    });
  }

  /**
   * OUTWARD movement: removes quantity from the batch.
   * delta = -quantity (negative, stored as-is).
   * Rejects if quantity > current (insufficient stock).
   */
  async stockOut(
    inventoryBatchId: number,
    dto: StockOutDto,
    performedBy: string,
  ) {
    return this.applyMovement({
      inventoryBatchId,
      type: MovementType.OUTWARD,
      notes: dto.notes ?? null,
      referenceNumber: dto.referenceNumber ?? null,
      performedBy,
      compute: (current) => {
        if (dto.quantity > current) {
          throw new BadRequestException(
            `Insufficient stock: requested ${dto.quantity}, available ${current}`,
          );
        }
        const delta = -dto.quantity; // negative
        return { delta, quantityAfter: current - dto.quantity };
      },
    });
  }

  /**
   * ADJUSTMENT movement: sets batch to an absolute target quantity.
   * delta = targetQuantity − currentQuantity (may be positive, negative, or zero).
   */
  async adjust(
    inventoryBatchId: number,
    dto: AdjustStockDto,
    performedBy: string,
  ) {
    return this.applyMovement({
      inventoryBatchId,
      type: MovementType.ADJUSTMENT,
      notes: dto.notes ?? null,
      referenceNumber: dto.referenceNumber ?? null,
      performedBy,
      compute: (current) => {
        const delta = dto.targetQuantity - current;
        return { delta, quantityAfter: dto.targetQuantity };
      },
    });
  }

  /**
   * Paginated, newest-first movement history for a batch.
   * Verifies the batch exists first so we return 404 rather than an empty
   * list when an invalid id is supplied.
   */
  async getMovements(inventoryBatchId: number, query: QueryMovementsDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;

    // Verify batch exists
    const batchExists = await this.prisma.inventoryBatch.findUnique({
      where: { id: inventoryBatchId },
      select: { id: true },
    });
    if (!batchExists) {
      throw new NotFoundException(`Inventory batch ${inventoryBatchId} not found`);
    }

    const where = {
      inventoryBatchId,
      ...(query.type && { type: query.type }),
    };

    const [data, total] = await Promise.all([
      this.prisma.stockMovement.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.stockMovement.count({ where }),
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
   * Shared transactional core for all three movement types.
   *
   * ATOMICITY: The quantity read, validation, quantity update, and movement
   * insert all happen inside a single Prisma $transaction. If any step
   * throws, Prisma automatically rolls back — the batch quantity stays
   * unchanged and no movement row is written.
   *
   * CONCURRENCY SAFETY: Prisma's interactive transactions (function-style
   * $transaction) use PostgreSQL's READ COMMITTED isolation by default.
   * To prevent two simultaneous stock-out requests from overselling, we
   * use a raw SQL `SELECT ... FOR UPDATE` to acquire a row-level lock on
   * the InventoryBatch row before reading quantity. This blocks any
   * concurrent transaction that also wants to modify the same batch until
   * we commit, making stock-out serializable at the row level without
   * needing full SERIALIZABLE isolation on the whole transaction.
   */
  private async applyMovement({
    inventoryBatchId,
    type,
    notes,
    referenceNumber,
    performedBy,
    compute,
  }: {
    inventoryBatchId: number;
    type: MovementType;
    notes: string | null;
    referenceNumber: string | null;
    performedBy: string;
    compute: (currentQuantity: number) => { delta: number; quantityAfter: number };
  }) {
    return this.prisma.$transaction(async (tx) => {
      // Acquire a row-level exclusive lock on this batch for the duration of
      // the transaction — prevents concurrent movements from reading a stale
      // quantity and overselling stock.
      const rows = await tx.$queryRaw<Array<{ quantity: number }>>`
        SELECT quantity FROM inventory_batches WHERE id = ${inventoryBatchId} FOR UPDATE
      `;

      if (rows.length === 0) {
        throw new NotFoundException(`Inventory batch ${inventoryBatchId} not found`);
      }

      const quantityBefore = rows[0].quantity;

      // Pure calculation — may throw BadRequestException (caught by NestJS)
      const { delta, quantityAfter } = compute(quantityBefore);

      // Update authoritative stock
      await tx.inventoryBatch.update({
        where: { id: inventoryBatchId },
        data: { quantity: quantityAfter },
      });

      // Record the immutable movement — all fields derived server-side
      const movement = await tx.stockMovement.create({
        data: {
          inventoryBatchId,
          type,
          delta,
          quantityBefore,
          quantityAfter,
          notes,
          referenceNumber,
          performedBy,
        },
      });

      return movement;
    });
  }
}
