import { apiClient } from "./api-client";
import type {
  CreateInventoryBatchInput,
  DeleteInventoryBatchResult,
  InventoryBatch,
  PaginatedInventory,
} from "@/types/inventory";

/**
 * Backend inventory controller is at GET /inventory/batches
 * (with page/pageSize/batchNumber). The query DTO has no free-text `search` —
 * filtering is done via `batchNumber` (partial, case-insensitive), which the
 * auth-store `forbidNonWhitelisted` global ValidationPipe would reject.
 */
export async function fetchInventory(params: { page: number; pageSize: number; batchNumber?: string }) {
  const { data } = await apiClient.get<PaginatedInventory>("/inventory/batches", { params });
  return data;
}

/** POST /inventory/batches — create a batch (STAFF/ADMIN). */
export async function createInventoryBatch(input: CreateInventoryBatchInput): Promise<InventoryBatch> {
  const { data } = await apiClient.post<InventoryBatch>("/inventory/batches", input);
  return data;
}

/** DELETE /inventory/batches/:id — delete a batch (ADMIN only). */
export async function deleteInventoryBatch(id: number): Promise<DeleteInventoryBatchResult> {
  const { data } = await apiClient.delete<DeleteInventoryBatchResult>(`/inventory/batches/${id}`);
  return data;
}
