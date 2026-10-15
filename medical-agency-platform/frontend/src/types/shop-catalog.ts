/**
 * Customer-facing Shop Catalog types.
 *
 * These mirror the response of GET /api/catalog (customer-safe projection).
 * Deliberately EXCLUDED by design — these fields never exist on these types:
 *   - Master Medicine.mrp (customer price comes only from ShopMedicine)
 *   - purchasePrice / supplier / InventoryBatch internals / StockMovement
 *
 * `availableQuantity` is the live summed InventoryBatch.quantity for the
 * medicine — the same pool the allocator and the counter sell from. It is
 * DERIVED on every read and can never drift from the sale path.
 */

export type StockStatus = "IN_STOCK" | "OUT_OF_STOCK";

/** One row of the customer catalog (an active ShopMedicine entry). */
export interface CustomerCatalogItem {
  /** Shop entry id — the id customers reference. */
  id: number;
  /** Master medicine id — kept for a later alternatives phase. */
  medicineId: number;
  name: string;
  manufacturer: string;
  packSize: string;
  /** Shop selling price (base, before discount) — decimal string. */
  sellingPrice: string;
  /** Optional discount percentage — decimal string or null. */
  discountPercent: string | null;
  /** Server-computed final price = sellingPrice × (1 − discount/100). */
  finalPrice: string;
  /** Live sellable units, summed from InventoryBatch. Never cached. */
  availableQuantity: number;
  /** Coarse availability derived from availableQuantity. */
  stockStatus: StockStatus;
}

export interface PaginatedCustomerCatalog {
  data: CustomerCatalogItem[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface CustomerCatalogQueryParams {
  page?: number;
  pageSize?: number;
  search?: string;
}

// ============================================================================
// Staff/Admin Shop Catalog management types (STAFF/ADMIN-only endpoints at
// /api/shop-medicines). Staff MAY see Master MRP here — this is the internal
// management surface, NOT the customer surface above.
// ============================================================================

/** Master Medicine subset returned inside a staff ShopMedicine row. */
export interface ShopMedicineMasterInfo {
  id: number;
  name: string;
  /** Master MRP — staff reference only, never shown to customers. */
  mrp: string;
  packSizeRaw: string;
  packForm: string | null;
  isDiscontinued: boolean;
  priceOnRequest: boolean;
  manufacturer: { id: number; name: string };
}

/** One ShopMedicine management row (GET /api/shop-medicines response item). */
export interface ShopMedicine {
  id: number;
  medicineId: number;
  medicine: ShopMedicineMasterInfo;
  /** Shop selling price (decimal string). */
  sellingPrice: string;
  /** Optional discount percentage (decimal string or null). */
  discountPercent: string | null;
  /** Server-computed final price for reference. */
  finalPrice: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedShopMedicines {
  data: ShopMedicine[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface ShopMedicinesQueryParams {
  page?: number;
  pageSize?: number;
  search?: string;
  isActive?: boolean;
}

export interface CreateShopMedicineInput {
  /** Must reference an EXISTING Master Medicine — never creates one. */
  medicineId: number;
  sellingPrice: number;
  discountPercent?: number;
}

export interface UpdateShopMedicineInput {
  sellingPrice?: number;
  /** null explicitly removes an existing discount. */
  discountPercent?: number | null;
  isActive?: boolean;
}
