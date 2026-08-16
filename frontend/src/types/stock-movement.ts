export type StockMovementType = "IN" | "OUT" | "ADJUSTMENT";

export interface StockMovement {
  id: number;
  inventoryBatchId: number;
  movementType: StockMovementType;
  quantity: number;
  quantityBefore: number;
  quantityAfter: number;
  reason: string | null;
  referenceType: string | null;
  referenceId: number | null;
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

export interface StockInInput {
  quantity: number;
  reason?: string;
  referenceType?: string;
  referenceId?: number;
}

export interface StockOutInput {
  quantity: number;
  reason?: string;
  referenceType?: string;
  referenceId?: number;
}

export interface AdjustStockInput {
  targetQuantity: number;
  reason?: string;
}
