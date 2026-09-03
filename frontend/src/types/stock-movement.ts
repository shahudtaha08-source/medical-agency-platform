/**
 * Types matching the actual Prisma StockMovement schema exactly:
 *   type          MovementType  (INWARD | OUTWARD | ADJUSTMENT)
 *   delta         Int           (signed: positive=inward, negative=outward, +/-=adjustment)
 *   quantityBefore Int
 *   quantityAfter  Int
 *   notes         String?
 *   referenceNumber String?
 *   performedBy   String?
 *   createdAt     DateTime
 */

export type MovementType = "INWARD" | "OUTWARD" | "ADJUSTMENT";

export interface StockMovement {
  id: number;
  inventoryBatchId: number;
  type: MovementType;
  delta: number;
  quantityBefore: number;
  quantityAfter: number;
  notes: string | null;
  referenceNumber: string | null;
  performedBy: string | null;
  createdAt: string;
}

export interface PaginatedMovements {
  data: StockMovement[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

/** POST /inventory/:id/stock-in */
export interface StockInInput {
  quantity: number;
  notes?: string;
  referenceNumber?: string;
}

/** POST /inventory/:id/stock-out */
export interface StockOutInput {
  quantity: number;
  notes?: string;
  referenceNumber?: string;
}

/** POST /inventory/:id/adjust */
export interface AdjustStockInput {
  targetQuantity: number;
  notes?: string;
  referenceNumber?: string;
}
