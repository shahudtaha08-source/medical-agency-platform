import { apiClient } from "./api-client";
import type {
  AdjustStockInput,
  PaginatedMovements,
  StockInInput,
  StockOutInput,
} from "@/types/stock-movement";

/**
 * POST /api/inventory/:id/stock-in
 * Returns the created StockMovement record.
 */
export async function stockIn(inventoryBatchId: number, input: StockInInput) {
  const { data } = await apiClient.post(`/inventory/${inventoryBatchId}/stock-in`, input);
  return data;
}

/**
 * POST /api/inventory/:id/stock-out
 * Returns the created StockMovement record.
 * 400 if quantity exceeds available stock.
 */
export async function stockOut(inventoryBatchId: number, input: StockOutInput) {
  const { data } = await apiClient.post(`/inventory/${inventoryBatchId}/stock-out`, input);
  return data;
}

/**
 * POST /api/inventory/:id/adjust
 * targetQuantity is the absolute final stock level.
 * Returns the created StockMovement record.
 */
export async function adjustStock(inventoryBatchId: number, input: AdjustStockInput) {
  const { data } = await apiClient.post(`/inventory/${inventoryBatchId}/adjust`, input);
  return data;
}

/**
 * GET /api/inventory/:id/movements
 * Paginated movement history, newest first.
 * Optional filter: type (INWARD | OUTWARD | ADJUSTMENT)
 */
export async function fetchMovements(
  inventoryBatchId: number,
  params: { page?: number; pageSize?: number; type?: string } = {},
): Promise<PaginatedMovements> {
  const { data } = await apiClient.get<PaginatedMovements>(
    `/inventory/${inventoryBatchId}/movements`,
    { params },
  );
  return data;
}
