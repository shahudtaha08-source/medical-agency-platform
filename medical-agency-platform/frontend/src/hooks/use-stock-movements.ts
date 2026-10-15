import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  adjustStock,
  fetchMovements,
  stockIn,
  stockOut,
} from "@/services/stock-movements.service";
import type {
  AdjustStockInput,
  StockInInput,
  StockOutInput,
} from "@/types/stock-movement";

/** Paginated movement history for a batch — newest first. */
export function useMovements(inventoryBatchId: number, page: number, pageSize = 10) {
  return useQuery({
    queryKey: ["stock-movements", inventoryBatchId, page, pageSize],
    queryFn: () => fetchMovements(inventoryBatchId, { page, pageSize }),
    enabled: inventoryBatchId > 0,
  });
}

/**
 * After any successful movement we invalidate:
 *   1. All pages of the inventory-list query — so the batch's updated
 *      quantity is reflected in the table immediately.
 *   2. The movement history for this specific batch — so the new record
 *      appears at the top of the history panel immediately.
 */
function useInvalidateAfterMovement(inventoryBatchId: number) {
  const queryClient = useQueryClient();
  return () => {
    // Invalidate all pages/sizes of the inventory list
    queryClient.invalidateQueries({ queryKey: ["inventory-list"] });
    // Invalidate movement history for this batch
    queryClient.invalidateQueries({ queryKey: ["stock-movements", inventoryBatchId] });
  };
}

export function useStockIn(inventoryBatchId: number) {
  const invalidate = useInvalidateAfterMovement(inventoryBatchId);
  return useMutation({
    mutationFn: (input: StockInInput) => stockIn(inventoryBatchId, input),
    onSuccess: invalidate,
  });
}

export function useStockOut(inventoryBatchId: number) {
  const invalidate = useInvalidateAfterMovement(inventoryBatchId);
  return useMutation({
    mutationFn: (input: StockOutInput) => stockOut(inventoryBatchId, input),
    onSuccess: invalidate,
  });
}

export function useAdjustStock(inventoryBatchId: number) {
  const invalidate = useInvalidateAfterMovement(inventoryBatchId);
  return useMutation({
    mutationFn: (input: AdjustStockInput) => adjustStock(inventoryBatchId, input),
    onSuccess: invalidate,
  });
}
