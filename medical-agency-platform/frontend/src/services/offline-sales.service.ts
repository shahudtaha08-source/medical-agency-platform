import { apiClient } from "./api-client";
import type {
  CreateOfflineSaleInput,
  OfflineSale,
  OfflineSaleQueryParams,
  PaginatedOfflineSales,
  VoidOfflineSaleResult,
} from "@/types/offline-sale";

/** POST /api/offline-sales — record a counter sale (STAFF/ADMIN). */
export async function createOfflineSale(input: CreateOfflineSaleInput): Promise<OfflineSale> {
  const { data } = await apiClient.post<OfflineSale>("/offline-sales", input);
  return data;
}

/** GET /api/offline-sales — paginated counter-sale register (STAFF/ADMIN). */
export async function fetchOfflineSales(
  params: OfflineSaleQueryParams,
): Promise<PaginatedOfflineSales> {
  const { data } = await apiClient.get<PaginatedOfflineSales>("/offline-sales", { params });
  return data;
}

/** GET /api/offline-sales/:id — one counter sale in full (STAFF/ADMIN). */
export async function fetchOfflineSale(id: number): Promise<OfflineSale> {
  const { data } = await apiClient.get<OfflineSale>(`/offline-sales/${id}`);
  return data;
}

/**
 * POST /api/offline-sales/:id/void — reverse a counter sale, returning stock
 * to its original batches (ADMIN only). The original record is preserved.
 */
export async function voidOfflineSale(
  id: number,
  reason?: string,
): Promise<VoidOfflineSaleResult> {
  const { data } = await apiClient.post<VoidOfflineSaleResult>(`/offline-sales/${id}/void`, {
    reason,
  });
  return data;
}
