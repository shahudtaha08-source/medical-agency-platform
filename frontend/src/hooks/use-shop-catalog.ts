import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createShopMedicine,
  fetchCustomerCatalog,
  fetchShopMedicines,
  updateShopMedicine,
} from "@/services/shop-catalog.service";
import type {
  CustomerCatalogQueryParams,
  CreateShopMedicineInput,
  ShopMedicinesQueryParams,
  UpdateShopMedicineInput,
} from "@/types/shop-catalog";

/**
 * Customer catalog data hook — backed exclusively by GET /api/catalog.
 * `placeholderData` keeps the table stable while paginating/searching,
 * mirroring the existing useMedicines hook behavior.
 */
export function useCustomerCatalog(params: CustomerCatalogQueryParams) {
  return useQuery({
    queryKey: ["shop-catalog", params],
    queryFn: () => fetchCustomerCatalog(params),
    placeholderData: (previousData) => previousData,
  });
}

// ============================================================================
// Staff/Admin Shop Catalog management hooks (STAFF/ADMIN-only endpoints).
// Invalidates both surfaces on mutation: an activate/deactivate or price
// change must be reflected in the customer catalog on next fetch.
// ============================================================================

export function useShopMedicines(params: ShopMedicinesQueryParams) {
  return useQuery({
    queryKey: ["shop-medicines", params],
    queryFn: () => fetchShopMedicines(params),
    placeholderData: (previousData) => previousData,
  });
}

function useInvalidateShopCatalog() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["shop-medicines"] });
    qc.invalidateQueries({ queryKey: ["shop-catalog"] });
  };
}

export function useCreateShopMedicine() {
  const invalidate = useInvalidateShopCatalog();
  return useMutation({
    mutationFn: (input: CreateShopMedicineInput) => createShopMedicine(input),
    onSuccess: invalidate,
  });
}

export function useUpdateShopMedicine(id: number) {
  const invalidate = useInvalidateShopCatalog();
  return useMutation({
    mutationFn: (input: UpdateShopMedicineInput) => updateShopMedicine(id, input),
    onSuccess: invalidate,
  });
}
