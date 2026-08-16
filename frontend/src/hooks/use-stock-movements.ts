import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { adjustStock, fetchMovements, stockIn, stockOut } from "@/services/stock-movements.service";
import type { AdjustStockInput, StockInInput, StockOutInput } from "@/types/stock-movement";

export function useMovements(inventoryBatchId: number, page: number, pageSize = 10) {
  return useQuery({
    queryKey: ["stock-movements", inventoryBatchId, page, pageSize],
    queryFn: () => fetchMovements(inventoryBatchId, { page, pageSize }),
    enabled: inventoryBatchId > 0,
  });
}

/**
 * INTEGRATION POINT: on success, these invalidate ["stock-movements", id]
 * and ["inventory", id] so the movement history and the batch's current
 * quantity both refetch. Adjust the ["inventory", id] key here to match
 * whatever query key your real Chunk 1 inventory-detail hook actually
 * uses, if it's named differently.
 */
function useInvalidateAfterMovement(inventoryBatchId: number) {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ["stock-movements", inventoryBatchId] });
    queryClient.invalidateQueries({ queryKey: ["inventory", inventoryBatchId] });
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
