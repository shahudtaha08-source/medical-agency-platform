/**
 * INTEGRATION POINT — everything in this file is an ASSUMPTION about your
 * real, local Inventory Chunk 1 implementation, which this workspace does
 * not have access to. Delete this file once merged and import your real
 * `InventoryBatch` Prisma type + `PrismaService` instead — the shapes here
 * only exist so stock-movements.service.ts can be written and type-checked
 * in isolation right now.
 *
 * If your real InventoryBatch field names differ from the ones given in
 * the task spec (id, medicineId, batchNumber, expiryDate, quantity,
 * purchasePrice, sellingPrice, minimumStockThreshold, supplierId,
 * createdAt, updatedAt), update this interface to match before merging.
 */

export interface InventoryBatchRecord {
  id: number;
  medicineId: number;
  batchNumber: string;
  expiryDate: Date;
  quantity: number;
  purchasePrice: unknown; // likely Prisma.Decimal in the real model — untyped here deliberately, this file never reads it
  sellingPrice: unknown;
  minimumStockThreshold: number;
  supplierId: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export const STOCK_MOVEMENT_TYPE = {
  IN: "IN",
  OUT: "OUT",
  ADJUSTMENT: "ADJUSTMENT",
} as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPE)[keyof typeof STOCK_MOVEMENT_TYPE];

export interface StockMovementRecord {
  id: number;
  inventoryBatchId: number;
  movementType: StockMovementType;
  quantity: number;
  quantityBefore: number;
  quantityAfter: number;
  reason: string | null;
  referenceType: string | null;
  referenceId: number | null;
  createdAt: Date;
}

/**
 * Minimal structural shape of the two Prisma delegates this module needs.
 * Once merged, your real generated `PrismaService` will satisfy this
 * interface automatically (Prisma's generated delegate methods are a
 * superset of what's declared here) — you can replace the constructor
 * param type in stock-movements.service.ts with your actual `PrismaService`
 * type directly and delete this interface, or keep it as a narrower
 * dependency-inversion boundary if you prefer.
 */
export interface InventoryBatchDelegate {
  findUnique(args: { where: { id: number } }): Promise<InventoryBatchRecord | null>;
  update(args: { where: { id: number }; data: { quantity: number } }): Promise<InventoryBatchRecord>;
}

export interface StockMovementCreateData {
  inventoryBatchId: number;
  movementType: StockMovementType;
  quantity: number;
  quantityBefore: number;
  quantityAfter: number;
  reason: string | null;
  referenceType: string | null;
  referenceId: number | null;
}

export interface StockMovementDelegate {
  create(args: { data: StockMovementCreateData }): Promise<StockMovementRecord>;
  findMany(args: {
    where: { inventoryBatchId: number; movementType?: StockMovementType };
    orderBy: { createdAt: "desc" };
    skip: number;
    take: number;
  }): Promise<StockMovementRecord[]>;
  count(args: { where: { inventoryBatchId: number; movementType?: StockMovementType } }): Promise<number>;
}

export interface StockMovementTransactionClient {
  inventoryBatch: InventoryBatchDelegate;
  stockMovement: StockMovementDelegate;
}

export interface StockMovementPrismaClient extends StockMovementTransactionClient {
  $transaction<T>(fn: (tx: StockMovementTransactionClient) => Promise<T>): Promise<T>;
}
