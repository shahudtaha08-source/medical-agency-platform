import { apiClient } from "./api-client";
import type {
  PaginatedTraceabilityBatches,
  PaginatedTraceabilityMovements,
  TraceabilityBatch,
  TraceabilityQueryParams,
} from "@/types/traceability";

/** GET /api/inventory/traceability — the ADMIN-only batch stock ledger. */
export async function fetchTraceabilityBatches(
  params: TraceabilityQueryParams,
): Promise<PaginatedTraceabilityBatches> {
  const { data } = await apiClient.get<PaginatedTraceabilityBatches>("/inventory/traceability", {
    params,
  });
  return data;
}

/** GET /api/inventory/traceability/:id — one batch in full, receipts included. */
export async function fetchTraceabilityBatch(id: number): Promise<TraceabilityBatch> {
  const { data } = await apiClient.get<TraceabilityBatch>(`/inventory/traceability/${id}`);
  return data;
}

/**
 * GET /api/inventory/traceability/:id/movements — the append-only movement
 * trail behind a batch's quantities.
 */
export async function fetchTraceabilityMovements(
  id: number,
  params: TraceabilityQueryParams = {},
): Promise<PaginatedTraceabilityMovements> {
  const { data } = await apiClient.get<PaginatedTraceabilityMovements>(
    `/inventory/traceability/${id}/movements`,
    { params },
  );
  return data;
}
