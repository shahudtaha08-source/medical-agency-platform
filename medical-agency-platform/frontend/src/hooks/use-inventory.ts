import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createInventoryBatch,
  deleteInventoryBatch,
  fetchInventory,
} from "@/services/inventory.service";
import type { CreateInventoryBatchInput } from "@/types/inventory";

export function useInventoryList(page: number, pageSize: number, batchNumber?: string) {
  return useQuery({
    queryKey: ["inventory-list", page, pageSize, batchNumber],
    queryFn: () => fetchInventory({ page, pageSize, batchNumber }),
    placeholderData: (previous) => previous,
    retry: false,
  });
}

/** After a create/delete, refetch every page of the inventory list. */
function useInvalidateInventoryList() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ["inventory-list"] });
  };
}

export function useCreateInventoryBatch() {
  const invalidate = useInvalidateInventoryList();
  return useMutation({
    mutationFn: (input: CreateInventoryBatchInput) => createInventoryBatch(input),
    onSuccess: invalidate,
  });
}

export function useDeleteInventoryBatch() {
  const invalidate = useInvalidateInventoryList();
  return useMutation({
    mutationFn: (id: number) => deleteInventoryBatch(id),
    onSuccess: invalidate,
  });
}