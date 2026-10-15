import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import {
  computeAdjustment,
  computeStockIn,
  computeStockOut,
  InsufficientStockError,
  InvalidQuantityError,
} from "./stock-movement-logic";
import { StockInDto } from "./dto/stock-in.dto";
import { StockOutDto } from "./dto/stock-out.dto";
import { AdjustStockDto } from "./dto/adjust-stock.dto";
import { QueryMovementsDto } from "./dto/query-movements.dto";
import {
  StockMovementPrismaClient,
  StockMovementRecord,
  STOCK_MOVEMENT_TYPE,
} from "./stock-movements.types";

/**
 * INTEGRATION POINT: constructor takes `StockMovementPrismaClient` (see
 * stock-movements.types.ts). In your real project, inject your existing
 * `PrismaService` here instead — once `StockMovement` and the
 * `InventoryBatch.quantity` field exist in your generated client, it will
 * already satisfy this interface. No other changes to this file should be
 * needed.
 *
 * INTEGRATION POINT: this class is written as its own `@Injectable()` so
 * it can be merged in either of two ways:
 *   (a) register it as an additional provider in your existing
 *       InventoryModule and inject it wherever needed (recommended — no
 *       changes to your existing InventoryService required), or
 *   (b) copy these method bodies directly into your existing
 *       InventoryService if you'd rather have one service class.
 */
@Injectable()
export class StockMovementsService {
  constructor(private readonly prisma: StockMovementPrismaClient) {}

  async stockIn(inventoryBatchId: number, dto: StockInDto): Promise<StockMovementRecord> {
    return this.applyMovement(inventoryBatchId, STOCK_MOVEMENT_TYPE.IN, dto.reason ?? null, dto.referenceType ?? null, dto.referenceId ?? null, (currentQuantity) =>
      computeStockIn(currentQuantity, dto.quantity),
    );
  }

  async stockOut(inventoryBatchId: number, dto: StockOutDto): Promise<StockMovementRecord> {
    return this.applyMovement(inventoryBatchId, STOCK_MOVEMENT_TYPE.OUT, dto.reason ?? null, dto.referenceType ?? null, dto.referenceId ?? null, (currentQuantity) =>
      computeStockOut(currentQuantity, dto.quantity),
    );
  }

  async adjust(inventoryBatchId: number, dto: AdjustStockDto): Promise<StockMovementRecord> {
    return this.applyMovement(inventoryBatchId, STOCK_MOVEMENT_TYPE.ADJUSTMENT, dto.reason ?? null, null, null, (currentQuantity) =>
      computeAdjustment(currentQuantity, dto.targetQuantity),
    );
  }

  /**
   * Shared transactional core for all three operations: read current
   * quantity, compute the change (pure function — may throw), update
   * InventoryBatch.quantity, and create the StockMovement row — all
   * inside ONE `$transaction`, so a failure at any step rolls back the
   * quantity change too. Nothing is ever written outside the transaction.
   */
  private async applyMovement(
    inventoryBatchId: number,
    movementType: (typeof STOCK_MOVEMENT_TYPE)[keyof typeof STOCK_MOVEMENT_TYPE],
    reason: string | null,
    referenceType: string | null,
    referenceId: number | null,
    computeChange: (currentQuantity: number) => { quantityBefore: number; quantityAfter: number; delta: number },
  ): Promise<StockMovementRecord> {
    return this.prisma.$transaction(async (tx) => {
      const batch = await tx.inventoryBatch.findUnique({ where: { id: inventoryBatchId } });
      if (!batch) {
        throw new NotFoundException(`Inventory batch ${inventoryBatchId} not found`);
      }

      let change: { quantityBefore: number; quantityAfter: number; delta: number };
      try {
        change = computeChange(batch.quantity);
      } catch (err) {
        if (err instanceof InsufficientStockError) throw new BadRequestException(err.message);
        if (err instanceof InvalidQuantityError) throw new BadRequestException(err.message);
        throw err;
      }

      await tx.inventoryBatch.update({
        where: { id: inventoryBatchId },
        data: { quantity: change.quantityAfter },
      });

      return tx.stockMovement.create({
        data: {
          inventoryBatchId,
          movementType,
          quantity: Math.abs(change.delta),
          quantityBefore: change.quantityBefore,
          quantityAfter: change.quantityAfter,
          reason,
          referenceType,
          referenceId,
        },
      });
    });
  }

  async getMovements(inventoryBatchId: number, query: QueryMovementsDto) {
    const where = {
      inventoryBatchId,
      ...(query.movementType && { movementType: query.movementType }),
    };

    const [data, total] = await Promise.all([
      this.prisma.stockMovement.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.stockMovement.count({ where }),
    ]);

    return {
      data,
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }
}
