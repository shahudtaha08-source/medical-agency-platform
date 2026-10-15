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
 * Wired to the real inventory endpoint: GET /inventory/batches?page=1&pageSize=1
 * (implemented in backend/src/inventory). It reads the paginated `meta.total`.
 * The optional `lowStockCount` summary field is NOT currently returned by the
 * backend inventory controller, so the low-stock card silently stays hidden —
 * it is never fabricated. If the endpoint is unavailable, `isError` is true
 * and the dashboard shows an honest "not connected" state.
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
