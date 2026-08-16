import { apiClient } from "./api-client";
import type {
  AdjustStockInput,
  PaginatedMovements,
  StockInInput,
  StockOutInput,
} from "@/types/stock-movement";

export async function stockIn(inventoryBatchId: number, input: StockInInput) {
  const { data } = await apiClient.post(`/inventory/${inventoryBatchId}/stock-in`, input);
  return data;
}

export async function stockOut(inventoryBatchId: number, input: StockOutInput) {
  const { data } = await apiClient.post(`/inventory/${inventoryBatchId}/stock-out`, input);
  return data;
}

export async function adjustStock(inventoryBatchId: number, input: AdjustStockInput) {
  const { data } = await apiClient.post(`/inventory/${inventoryBatchId}/adjust`, input);
  return data;
}

export async function fetchMovements(
  inventoryBatchId: number,
  params: { page?: number; pageSize?: number; movementType?: string } = {},
): Promise<PaginatedMovements> {
  const { data } = await apiClient.get<PaginatedMovements>(`/inventory/${inventoryBatchId}/movements`, { params });
  return data;
}
