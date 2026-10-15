/**
 * Shop Catalog status of a batch's medicine, resolved server-side via
 * InventoryBatch.medicineId → Medicine → ShopMedicine (unique).
 * null shopCatalog = the medicine is Not Added to the Shop Catalog.
 */
export type ShopCatalogStatus = "ACTIVE" | "INACTIVE";

/**
 * Shop Catalog info flattened onto an inventory batch read.
 * PRICE BOUNDARY: sellingPrice/finalPrice here are ShopMedicine prices —
 * the customer catalog price. InventoryBatch.sellingPrice (batch economics)
 * and Master MRP are different concepts and are never synchronized.
 */
export interface BatchShopCatalogInfo {
  shopMedicineId: number;
  sellingPrice: string;
  discountPercent: string | null;
  finalPrice: string;
  status: ShopCatalogStatus;
}

export interface InventoryBatch {
  id: number;
  medicineId: number;
  medicine?: { id: number; name: string };
  batchNumber: string;
  expiryDate: string;
  quantity: number;
  purchasePrice: string;
  /** Batch-level selling price (batch economics — NOT the customer shop price). */
  sellingPrice: string;
  minimumStockThreshold: number;
  supplierId: number | null;
  /** null = the batch's medicine is Not Added to the Shop Catalog. */
  shopCatalog?: BatchShopCatalogInfo | null;
}

export interface PaginatedInventory {
  data: InventoryBatch[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

/** Body for POST /inventory/batches — mirrors CreateInventoryBatchDto. */
export interface CreateInventoryBatchInput {
  medicineId: number;
  batchNumber: string;
  expiryDate: string;
  quantity: number;
  purchasePrice: number;
  sellingPrice: number;
  minimumStockThreshold?: number;
  supplierId?: number;
}

/** Response for DELETE /inventory/batches/:id (ADMIN only). */
export interface DeleteInventoryBatchResult {
  id: number;
  deleted: boolean;
}
