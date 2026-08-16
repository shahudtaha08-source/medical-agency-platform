import { useQuery } from "@tanstack/react-query";
import { fetchInventory } from "@/services/inventory.service";

export function useInventoryList(page: number, pageSize: number, search?: string) {
  return useQuery({
    queryKey: ["inventory-list", page, pageSize, search],
    queryFn: () => fetchInventory({ page, pageSize, search }),
    placeholderData: (previous) => previous,
    retry: false,
  });
}
