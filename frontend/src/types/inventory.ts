export interface InventoryBatch {
  id: number;
  medicineId: number;
  medicine?: { id: number; name: string };
  batchNumber: string;
  expiryDate: string;
  quantity: number;
  purchasePrice: string;
  sellingPrice: string;
  minimumStockThreshold: number;
  supplierId: number | null;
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
