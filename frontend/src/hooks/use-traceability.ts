import { useQuery } from "@tanstack/react-query";
import {
  fetchTraceabilityBatch,
  fetchTraceabilityBatches,
  fetchTraceabilityMovements,
} from "@/services/traceability.service";
import type { TraceabilityQueryParams } from "@/types/traceability";

/** Every traceability cache is keyed under this root. */
const TRACEABILITY = "traceability";

/** The ADMIN-only batch stock ledger (paginated + filtered server-side). */
export function useTraceabilityBatches(params: TraceabilityQueryParams) {
  return useQuery({
    queryKey: [TRACEABILITY, "list", params],
    queryFn: () => fetchTraceabilityBatches(params),
    placeholderData: (prev) => prev,
  });
}

/** One batch in full, including every approved source receipt. */
export function useTraceabilityBatch(id: number | null) {
  return useQuery({
    queryKey: [TRACEABILITY, "detail", id],
    queryFn: () => fetchTraceabilityBatch(id as number),
    enabled: id != null,
  });
}

/** The movement timeline for one batch (newest first). */
export function useTraceabilityMovements(
  id: number | null,
  params: TraceabilityQueryParams = {},
) {
  return useQuery({
    queryKey: [TRACEABILITY, "movements", id, params],
    queryFn: () => fetchTraceabilityMovements(id as number, params),
    enabled: id != null,
    placeholderData: (prev) => prev,
  });
}
