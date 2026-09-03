import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/services/api-client";
import { fetchMedicineFilters, fetchMedicines } from "@/services/medicines.service";

export function useMedicineCatalogStats() {
  return useQuery({
    queryKey: ["dashboard", "medicine-catalog-stats"],
    queryFn: async () => {
      const [medicinesPage, filters] = await Promise.all([
        fetchMedicines({ page: 1, pageSize: 1 }),
        fetchMedicineFilters(),
      ]);
      return {
        totalMedicines: medicinesPage.meta.total,
        totalManufacturers: filters.manufacturers.length,
      };
    },
  });
}

/**
 * INTEGRATION POINT: this workspace never built a real, wired-up Inventory
 * API — only standalone Chunk 2 code (see backend/deliverables/inventory-chunk2)
 * that assumes an InventoryBatch model this environment's database doesn't
 * have. This hook attempts a conventional `GET /inventory?page=1&pageSize=1`
 * call (matching the exact pagination shape the real Medicines endpoint
 * uses), so IF your local backend exposes that same shape, this card will
 * populate with real numbers automatically. If the endpoint doesn't exist
 * or returns something unexpected, `isError` is true and the dashboard
 * shows an honest "not connected" state — it never fabricates a count.
 */
export function useInventoryStats() {
  return useQuery({
    queryKey: ["dashboard", "inventory-stats"],
    queryFn: async () => {
      const { data } = await apiClient.get<{ meta: { total: number }; lowStockCount?: number }>("/inventory/batches", {
        params: { page: 1, pageSize: 1 },
      });
      if (typeof data?.meta?.total !== "number") {
        throw new Error("Unexpected inventory response shape");
      }
      return { totalBatches: data.meta.total, lowStockCount: data.lowStockCount };
    },
    retry: false,
  });
}
