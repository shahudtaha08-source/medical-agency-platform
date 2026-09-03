/** Matches the Prisma Supplier model: id, name, createdAt.
 *  The _count.inventoryBatches field is included by the API to show
 *  how many batches reference this supplier. */
export interface Supplier {
  id: number;
  name: string;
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
