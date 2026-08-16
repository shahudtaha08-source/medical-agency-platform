import { apiClient } from "./api-client";
import type { PaginatedInventory } from "@/types/inventory";

/**
 * INTEGRATION POINT: assumes `GET /inventory` follows the same
 * page/pageSize/search pagination shape as the real, verified
 * `GET /medicines` endpoint. If your local Inventory API differs, only
 * this function needs to change — the rest of the inventory UI consumes
 * it through the typed `PaginatedInventory` shape, not this URL directly.
 */
export async function fetchInventory(params: { page: number; pageSize: number; search?: string }) {
  const { data } = await apiClient.get<PaginatedInventory>("/inventory", { params });
  return data;
}
