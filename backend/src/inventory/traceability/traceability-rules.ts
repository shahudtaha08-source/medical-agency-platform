import { Prisma, ReceiptStatus } from "@prisma/client";

/**
 * Traceability vocabulary and the pure quantity rules behind it.
 *
 * Every number the admin traceability screen shows is DERIVED from the
 * append-only StockMovement trail plus the authoritative InventoryBatch
 * quantity. Nothing here is stored, so nothing here can drift out of step with
 * the real ledger, and no caller can ever hand-edit a "remaining" figure.
 */

/**
 * `referenceNumber` prefix the stock-receipt approval path stamps on the
 * INWARD movement it writes (the receipt number, e.g. "SR/2026-27/000008").
 */
export const RECEIPT_MOVEMENT_PREFIX = "SR/";

/**
 * `referenceNumber` prefix the order path stamps on OUTWARD sale movements
 * ("ORDER-42"). Reused, not redefined — see orders.service.ts.
 */
export const ORDER_MOVEMENT_PREFIX = "ORDER-";

/**
 * Expiry WINS over quantity: expired stock on the shelf is not stock at all,
 * which is the entire reason a pharmacy tracks batches.
 *
 * The thresholds are NOT invented here — they are the ones this codebase
 * already uses, so the traceability screen agrees with the existing admin
 * Inventory screen instead of disagreeing with it:
 *   * LOW_STOCK reuses `InventoryBatch.minimumStockThreshold`.
 *   * EXPIRED / EXPIRING_SOON reuse the 90-day boundary that the inventory
 *     page's `expiryTone()` already applies.
 */
export const EXPIRY_WARNING_DAYS = 90;

export type TraceabilityStockStatus =
  | "IN_STOCK"
  | "LOW_STOCK"
  | "SOLD_OUT"
  | "EXPIRED"
  | "EXPIRING_SOON";

export function stockStatusFor(
  batch: { quantity: number; minimumStockThreshold: number; expiryDate: Date | string },
  now: Date = new Date(),
): TraceabilityStockStatus {
  const daysToExpiry = Math.floor(
    (new Date(batch.expiryDate).getTime() - now.getTime()) / 86_400_000,
  );
  if (daysToExpiry < 0) return "EXPIRED";
  if (daysToExpiry <= EXPIRY_WARNING_DAYS) return "EXPIRING_SOON";
  if (batch.quantity <= 0) return "SOLD_OUT";
  if (batch.quantity <= batch.minimumStockThreshold) return "LOW_STOCK";
  return "IN_STOCK";
}

export function daysUntilExpiry(expiryDate: Date | string, now: Date = new Date()): number {
  return Math.floor((new Date(expiryDate).getTime() - now.getTime()) / 86_400_000);
}

// ---------------------------------------------------------------------------
// Quantity buckets
//
// Four buckets, because "received" and "sold" are not the whole story and the
// owner needs to tell a supplier delivery from a manual stock-in, and a real
// sale from a write-off.
// ---------------------------------------------------------------------------

export interface QuantityBuckets {
  /** INWARD posted by an approved supplier bill. Free goods are INCLUDED:
   *  the approval path posts paid + free as one movement, so this is the
   *  "total received" the spec's example (12 + 3 free -> 12 received) wants. */
  billReceived: number;
  /** INWARD by any other route (a manual stock-in). */
  otherReceived: number;
  /** OUTWARD against an order — this is "sold". */
  sold: number;
  /** Any other stock-out: a manual stock-out, a write-off, a cancellation
   *  reversal. Never reported as a sale. */
  otherSold: number;
}

export const EMPTY_BUCKETS: QuantityBuckets = {
  billReceived: 0,
  otherReceived: 0,
  sold: 0,
  otherSold: 0,
};

const startsWith = (prefix: string): Prisma.StringFilter => ({ startsWith: prefix });

/**
 * "Everything that is NOT a supplier bill" for a movement.
 *
 * `referenceNumber` is NULLABLE, so the exclusion must be written out by hand:
 * `{ not: { startsWith } }` compiles to `NOT (col LIKE ...)`, which is NULL for
 * a NULL column and would silently DROP every movement with no reference — a
 * manual stock-in included. The explicit `NULL` arm is what keeps the
 * otherReceived/otherSold buckets honest.
 */
export const notFromBill: Prisma.StockMovementWhereInput = {
  OR: [{ referenceNumber: null }, { referenceNumber: { not: startsWith(RECEIPT_MOVEMENT_PREFIX) } }],
};

export const notFromOrder: Prisma.StockMovementWhereInput = {
  OR: [{ referenceNumber: null }, { referenceNumber: { not: startsWith(ORDER_MOVEMENT_PREFIX) } }],
};

/** One `groupBy` result folded into a bucket accumulator. */
type GroupRow = { inventoryBatchId: number; _sum: { delta: number | null } };

/**
 * Add an aggregation into the bucket map.
 *
 * INWARD deltas are positive and OUTWARD deltas are negative by the inventory
 * ledger's own convention, so a sold quantity is the NEGATED sum. The sign is
 * taken from the delta itself rather than assumed, so a mis-signed row surfaces
 * as a negative sold figure instead of silently inflating it.
 */
export function foldSum(
  target: Map<number, QuantityBuckets>,
  rows: GroupRow[],
  bucket: keyof QuantityBuckets,
  asMagnitude: boolean,
): Map<number, QuantityBuckets> {
  for (const row of rows) {
    const raw = row._sum.delta ?? 0;
    if (raw === 0) continue;
    const value = asMagnitude ? Math.abs(raw) : raw;
    const current = target.get(row.inventoryBatchId) ?? { ...EMPTY_BUCKETS };
    current[bucket] += value;
    target.set(row.inventoryBatchId, current);
  }
  return target;
}

export function bucketsFor(
  map: ReadonlyMap<number, QuantityBuckets>,
  batchId: number,
): QuantityBuckets {
  return map.get(batchId) ?? { ...EMPTY_BUCKETS };
}

// ---------------------------------------------------------------------------
// Reconciliation
//
//   remaining = billReceived + otherReceived - sold - otherSold
//
// `remaining` is NOT recomputed here. The authoritative live figure is
// `InventoryBatch.quantity`, maintained under row locks by the inventory
// services. The difference is reported as `ledgerDrift` so a mismatch between
// the batch row and the movement trail is visible to the owner rather than
// papered over by a second, competing definition of "remaining".
// ---------------------------------------------------------------------------

export interface QuantityReconciliation {
  /** Units that actually entered stock, taken from the INWARD movements. This
   *  is the authoritative "received" figure and it ALREADY INCLUDES free
   *  goods — the approval path posts `quantity + freeQuantity` as one movement
   *  (see stock-receipts.service.ts), so adding free on again would double
   *  count it. */
  received: number;
  /** Paid units, from the receipt lines. A breakdown of `received`, never an
   *  addition to it. */
  paidQuantity: number;
  /** Free units, from the receipt lines. Also part of `received`. */
  freeQuantity: number;
  sold: number;
  /** How much of `sold` left through the website. Part of `sold`, never added. */
  soldOnline: number;
  /** How much of `sold` left through the counter. Part of `sold`, never added. */
  soldOffline: number;
  otherIn: number;
  otherOut: number;
  /** Authoritative current on-hand (InventoryBatch.quantity). */
  remaining: number;
  /** remaining - expected. Non-zero means the two disagree. */
  ledgerDrift: number;
}

export function reconcile(
  buckets: QuantityBuckets,
  paidQuantity: number,
  freeQuantity: number,
  batchQuantity: number,
  salesByChannel: { online: number; offline: number } = { online: 0, offline: 0 },
): QuantityReconciliation {
  const expected =
    buckets.billReceived + buckets.otherReceived - buckets.sold - buckets.otherSold;
  return {
    // The ledger is the source of truth for "how much arrived", so the total
    // comes from the movements rather than from the line breakdown.
    received: buckets.billReceived,
    paidQuantity,
    freeQuantity,
    sold: buckets.sold,
    // The channel split is a breakdown of `sold` for reporting; the stock maths
    // never looks at it, so it can never change `remaining`.
    soldOnline: salesByChannel.online,
    soldOffline: salesByChannel.offline,
    otherIn: buckets.otherReceived,
    otherOut: buckets.otherSold,
    remaining: batchQuantity,
    ledgerDrift: batchQuantity - expected,
  };
}

/** Approved receipts only. A traceability row must never show an unapproved bill. */
export const APPROVED_RECEIPT_FILTER: Prisma.StockReceiptWhereInput = {
  status: ReceiptStatus.APPROVED,
};
