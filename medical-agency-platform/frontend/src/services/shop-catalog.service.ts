import { apiClient } from "./api-client";
import type {
  CreateShopMedicineInput,
  CustomerCatalogQueryParams,
  PaginatedCustomerCatalog,
  PaginatedShopMedicines,
  ShopMedicine,
  ShopMedicinesQueryParams,
  UpdateShopMedicineInput,
} from "@/types/shop-catalog";

/**
 * Customer-facing Shop Catalog service.
 *
 * Talks ONLY to GET /api/catalog — never /api/medicines (Master Catalog,
 * staff/admin surface), never inventory endpoints. The backend enforces
 * the customer-safe projection (no Master MRP, no internal stock data);
 * this service adds nothing and strips nothing.
 */
export async function fetchCustomerCatalog(
  params: CustomerCatalogQueryParams,
): Promise<PaginatedCustomerCatalog> {
  const { data } = await apiClient.get<PaginatedCustomerCatalog>("/catalog", { params });
  return data;
}

// ============================================================================
// Staff/Admin Shop Catalog management (STAFF/ADMIN-only endpoints).
// Same service file, separate surface — mirrors the backend's split between
// /api/catalog (customer) and /api/shop-medicines (staff/admin).
// ============================================================================

export async function fetchShopMedicines(
  params: ShopMedicinesQueryParams,
): Promise<PaginatedShopMedicines> {
  const { data } = await apiClient.get<PaginatedShopMedicines>("/shop-medicines", { params });
  return data;
}

export async function fetchShopMedicine(id: number): Promise<ShopMedicine> {
  const { data } = await apiClient.get<ShopMedicine>(`/shop-medicines/${id}`);
  return data;
}

export async function createShopMedicine(input: CreateShopMedicineInput): Promise<ShopMedicine> {
  const { data } = await apiClient.post<ShopMedicine>("/shop-medicines", input);
  return data;
}

/**
 * PATCH /api/shop-medicines/:id — medicineId is immutable per backend
 * contract; this input type deliberately has no medicineId field.
 */
export async function updateShopMedicine(
  id: number,
  input: UpdateShopMedicineInput,
): Promise<ShopMedicine> {
  const { data } = await apiClient.patch<ShopMedicine>(`/shop-medicines/${id}`, input);
  return data;
}
