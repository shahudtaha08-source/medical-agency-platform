import { Injectable } from "@nestjs/common";
import { MovementSource, MovementType, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";

/**
 * THE single place stock is taken from and given back to a batch.
 *
 * Why this exists
 * ---------------
 * A pharmacy has two sales channels — the website and the counter — and the
 * one thing that must never happen is for them to keep separate stock. If the
 * website and the till each had their own balance, the sum on the shelf would
 * disagree with the sum in the system, and one of them would eventually sell
 * stock the other had already promised.
 *
 * So there is exactly ONE authoritative balance (`InventoryBatch.quantity`),
 * and both channels reach it through this service. An online order and a
 * counter sale call the SAME `consume()`, which performs the SAME locked
 * FEFO allocation and writes the SAME kind of OUTWARD movement. The only
 * difference between the two is the `MovementSource` stamped on the movement,
 * which is a reporting distinction, not a stock distinction.
 *
 * Concurrency
 * -----------
 * Both channels take row-level exclusive locks (`SELECT ... FOR UPDATE`) inside
 * a database transaction before reading any quantity. Under PostgreSQL's
 * READ COMMITTED, a blocked `FOR UPDATE` re-reads the row's LATEST committed
 * version once the lock is granted, so the second of two concurrent sales sees
 * the first sale's deduction and refuses to oversell. This is the same
 * mechanism the order flow already relied on; it is now shared rather than
 * reimplemented.
 */

/**
 * Thrown when the locked, live balance cannot cover a request. Carries the
 * real available figure so the caller can render the owner's wording —
 * "Only 9 units are currently available" — instead of a generic error.
 */
export class InsufficientStockError extends Error {
  constructor(
    readonly medicineId: number,
    readonly medicineName: string,
    readonly requested: number,
    readonly available: number,
  ) {
    super(
      `Only ${available} unit${available === 1 ? "" : "s"} of ${medicineName} ` +
        `${available === 1 ? "is" : "are"} currently available.`,
    );
    this.name = "InsufficientStockError";
  }
}

/** Thrown when a caller names a batch that does not exist or holds no stock. */
export class BatchUnavailableError extends Error {
  constructor(readonly inventoryBatchId: number, readonly medicineName: string) {
    super(`Batch #${inventoryBatchId} for ${medicineName} is not available.`);
    this.name = "BatchUnavailableError";
  }
}

/** One line of demand, from either sales channel. */
export interface StockDemand {
  medicineId: number;
  medicineName: string;
  quantity: number;
  /**
   * When set, ONLY this batch may be used — a clerk selling a specific batch
   * off the shelf. When null the allocation is FEFO, identical to what an
   * online order does.
   */
  inventoryBatchId?: number | null;
}

export interface BatchAllocation {
  inventoryBatchId: number;
  batchNumber: string | null;
  expiryDate: Date | null;
  take: number;
  quantityBefore: number;
  quantityAfter: number;
}

export interface AllocationOutcome {
  medicineId: number;
  medicineName: string;
  requested: number;
  allocations: BatchAllocation[];
}

/** Who is doing it and what to stamp on the movement rows. */
export interface MovementContext {
  source: MovementSource;
  /** Written to `reference_number`; the transaction's own handle for reversal. */
  referenceNumber: string;
  performedBy: string;
  performedByUserId?: number | null;
  /** Human summary, e.g. "Online order #42" or "Counter sale CS/2026-27/000001". */
  notes: string;
}

@Injectable()
export class StockAllocationService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Take stock for a set of demands and write the matching OUTWARD movements.
   *
   * MUST be called inside a transaction the caller owns, because the caller
   * also has to persist its own document (an Order or an OfflineSale) and the
   * two must commit or roll back together. There is deliberately no
   * `$transaction` here: nesting one would defeat the caller's atomicity.
   *
   * All-or-nothing: any shortage throws, and the caller's transaction rolls
   * back, so a multi-line sale can never be half-recorded.
   */
  async consume(
    tx: Prisma.TransactionClient,
    demands: StockDemand[],
    context: MovementContext,
  ): Promise<AllocationOutcome[]> {
    // Units this call has already taken, per batch. Two lines for the same
    // medicine in one sale must not both see the pre-line stock.
    const takenSoFar = new Map<number, number>();
    const outcomes: AllocationOutcome[] = [];

    for (const demand of demands) {
      const allocations = await this.allocate(
        tx,
        demand,
        (batchId) => takenSoFar.get(batchId) ?? 0,
        (batchId, take) => takenSoFar.set(batchId, (takenSoFar.get(batchId) ?? 0) + take),
      );
      outcomes.push({
        medicineId: demand.medicineId,
        medicineName: demand.medicineName,
        requested: demand.quantity,
        allocations,
      });
    }

    // Movements are written only after every line has been proven satisfiable,
    // so a failure on the last line leaves no movement rows behind at all.
    for (const outcome of outcomes) {
      for (const allocation of outcome.allocations) {
        await this.applyAllocation(tx, allocation, MovementType.OUTWARD, context);
      }
    }
    return outcomes;
  }

  /**
   * Put stock back to the EXACT batches it came from, by reading the original
   * OUTWARD movements for a reference.
   *
   * This is how a cancelled order and a voided counter sale are reversed. It
   * never re-runs FEFO, because returning units to "the batch that is nearest
   * to expiry" would put stock in a different physical box than the one it left
   * from and would corrupt both the batch audit trail and the expiry schedule.
   */
  async restoreFromReference(
    tx: Prisma.TransactionClient,
    referenceNumber: string,
    context: MovementContext,
  ): Promise<{ restored: number; batches: number }> {
    const movements = await tx.stockMovement.findMany({
      where: { referenceNumber, type: MovementType.OUTWARD, delta: { lt: 0 } },
      orderBy: { id: "asc" },
      select: { inventoryBatchId: true, delta: true },
    });
    if (movements.length === 0) {
      return { restored: 0, batches: 0 };
    }

    // One lock per distinct batch, then sum the units each one owes back.
    const owedByBatch = new Map<number, number>();
    for (const mv of movements) {
      owedByBatch.set(
        mv.inventoryBatchId,
        (owedByBatch.get(mv.inventoryBatchId) ?? 0) + Math.abs(mv.delta),
      );
    }

    let restored = 0;
    for (const [batchId, owed] of owedByBatch) {
      const rows = await tx.$queryRaw<Array<{ quantity: number }>>`
        SELECT quantity FROM inventory_batches WHERE id = ${batchId} FOR UPDATE
      `;
      if (rows.length === 0) {
        throw new BatchUnavailableError(batchId, `batch #${batchId}`);
      }
      const quantityBefore = rows[0].quantity;
      const allocation: BatchAllocation = {
        inventoryBatchId: batchId,
        batchNumber: null,
        expiryDate: null,
        take: owed,
        quantityBefore,
        quantityAfter: quantityBefore + owed,
      };
      await this.applyAllocation(tx, allocation, MovementType.INWARD, context);
      restored += owed;
    }
    return { restored, batches: owedByBatch.size };
  }

  // -----------------------------------------------------------------------
  // Internals
  // -----------------------------------------------------------------------

  /**
   * Lock the candidate batches and work out how much each one gives up.
   *
   * FEFO (`expiry_date ASC, id ASC`) is the deterministic policy: sell what
   * expires soonest first so nothing is written off, and break ties on id so
   * two batches sharing an expiry date still resolve the same way every time.
   */
  private async allocate(
    tx: Prisma.TransactionClient,
    demand: StockDemand,
    takenFrom: (batchId: number) => number,
    recordTaken: (batchId: number, take: number) => void,
  ): Promise<BatchAllocation[]> {
    const rows =
      demand.inventoryBatchId != null
        ? await tx.$queryRaw<LockedBatch[]>`
            SELECT id, medicine_id, batch_number, expiry_date, quantity
            FROM inventory_batches
            WHERE id = ${demand.inventoryBatchId}
            FOR UPDATE
          `
        : await tx.$queryRaw<LockedBatch[]>`
            SELECT id, medicine_id, batch_number, expiry_date, quantity
            FROM inventory_batches
            WHERE medicine_id = ${demand.medicineId} AND quantity > 0
            ORDER BY expiry_date ASC, id ASC
            FOR UPDATE
          `;

    if (rows.length === 0) {
      if (demand.inventoryBatchId != null) {
        throw new BatchUnavailableError(demand.inventoryBatchId, demand.medicineName);
      }
      throw new InsufficientStockError(demand.medicineId, demand.medicineName, demand.quantity, 0);
    }

    // A named batch must belong to the medicine being sold, otherwise a client
    // could sell product X out of product Y's batch.
    if (demand.inventoryBatchId != null) {
      const batch = rows[0];
      if (batch.medicine_id !== demand.medicineId) {
        throw new BatchUnavailableError(batch.id, demand.medicineName);
      }
      // `takenFrom` matters here: a second line in the same sale naming this
      // batch must see the balance the first line left, not the pre-sale one.
      const quantityBefore = batch.quantity - takenFrom(batch.id);
      if (quantityBefore < demand.quantity) {
        throw new InsufficientStockError(
          demand.medicineId,
          `${demand.medicineName} (batch ${batch.batch_number ?? batch.id})`,
          demand.quantity,
          Math.max(0, quantityBefore),
        );
      }
      recordTaken(batch.id, demand.quantity);
      return [
        {
          inventoryBatchId: batch.id,
          batchNumber: batch.batch_number,
          expiryDate: batch.expiry_date,
          take: demand.quantity,
          quantityBefore,
          quantityAfter: quantityBefore - demand.quantity,
        },
      ];
    }

    const allocations: BatchAllocation[] = [];
    let remaining = demand.quantity;
    let available = 0;

    for (const batch of rows) {
      // Movements are written at the END of `consume`, so every line in this
      // sale reads the same DB snapshot and the running `takenFrom` total is
      // what carries the effect of earlier lines forward. Without that, two
      // lines drawing on one batch would each write the same `quantityAfter`
      // and the second write would silently put stock back.
      const stillAvailable = Math.max(0, batch.quantity - takenFrom(batch.id));
      available += stillAvailable;
      if (remaining <= 0 || stillAvailable <= 0) continue;

      const take = Math.min(stillAvailable, remaining);
      recordTaken(batch.id, take);
      allocations.push({
        inventoryBatchId: batch.id,
        batchNumber: batch.batch_number,
        expiryDate: batch.expiry_date,
        take,
        quantityBefore: stillAvailable,
        quantityAfter: stillAvailable - take,
      });
      remaining -= take;
    }

    if (remaining > 0) {
      // The shortfall is reported against the REAL locked balance, which is
      // what the owner sees on the shelf and in the till.
      throw new InsufficientStockError(
        demand.medicineId,
        demand.medicineName,
        demand.quantity,
        available,
      );
    }
    return allocations;
  }

  /**
   * Write the batch quantity and its movement together. Called only from
   * inside a transaction that already holds this batch's row lock.
   */
  private async applyAllocation(
    tx: Prisma.TransactionClient,
    allocation: BatchAllocation,
    type: MovementType,
    context: MovementContext,
  ) {
    const delta = type === MovementType.OUTWARD ? -allocation.take : allocation.take;
    await tx.inventoryBatch.update({
      where: { id: allocation.inventoryBatchId },
      data: { quantity: allocation.quantityAfter },
    });
    await tx.stockMovement.create({
      data: {
        inventoryBatchId: allocation.inventoryBatchId,
        type,
        delta,
        quantityBefore: allocation.quantityBefore,
        quantityAfter: allocation.quantityAfter,
        notes: context.notes,
        referenceNumber: context.referenceNumber,
        performedBy: context.performedBy,
        source: context.source,
        performedByUserId: context.performedByUserId ?? null,
      },
    });
  }
}

interface LockedBatch {
  id: number;
  medicine_id: number;
  batch_number: string | null;
  expiry_date: Date | null;
  quantity: number;
}
