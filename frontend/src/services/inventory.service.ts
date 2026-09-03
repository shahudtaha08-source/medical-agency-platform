import { apiClient } from "./api-client";
import type { PaginatedInventory } from "@/types/inventory";

/**
 * Backend inventory controller is at GET /inventory/batches (with page/pageSize/search).
 */
export async function fetchInventory(params: { page: number; pageSize: number; search?: string }) {
  const { data } = await apiClient.get<PaginatedInventory>("/inventory/batches", { params });
  return data;
}
