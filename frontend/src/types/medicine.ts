export interface Manufacturer {
  id: number;
  name: string;
}

export interface Medicine {
  id: number;
  name: string;
  manufacturerId: number;
  manufacturer: Manufacturer;
  mrp: string; // Prisma Decimal serializes as string over JSON
  isDiscontinued: boolean;
  priceOnRequest: boolean;
  packForm: string | null;
  packContainer: string | null;
  packQuantity: string | null;
  packUnit: string | null;
  packSizeRaw: string;
  composition1: string | null;
  composition2: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedMedicines {
  data: Medicine[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface MedicineFilterOptions {
  manufacturers: Manufacturer[];
  packForms: string[];
}

export interface MedicineQueryParams {
  page?: number;
  pageSize?: number;
  search?: string;
  manufacturerId?: number;
  packForm?: string;
  composition?: string;
  sortBy?: "name" | "mrp" | "createdAt";
  sortOrder?: "asc" | "desc";
}
