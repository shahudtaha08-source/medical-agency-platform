/** Matches the Prisma Supplier model: id, name, gstin, createdAt.
 *  The _count.inventoryBatches field is included by the API to show
 *  how many batches reference this supplier. `gstin` is a plain scalar on the
 *  model, so the API returns it alongside the id and name; it is used to match
 *  a supplier bill against a supplier record. */
export interface Supplier {
  id: number;
  name: string;
  /** Supplier's GSTIN, as printed on their bills. Null when not on file. */
  gstin: string | null;
  createdAt: string;
  _count: {
    inventoryBatches: number;
  };
}

export interface PaginatedSuppliers {
  data: Supplier[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface CreateSupplierInput {
  name: string;
}

export interface UpdateSupplierInput {
  name: string;
}
