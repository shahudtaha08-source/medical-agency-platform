import { apiClient } from "./api-client";
import type {
  CreateSupplierInput,
  PaginatedSuppliers,
  Supplier,
  UpdateSupplierInput,
} from "@/types/supplier";

export async function fetchSuppliers(params: {
  page?: number;
  pageSize?: number;
  search?: string;
}): Promise<PaginatedSuppliers> {
  const { data } = await apiClient.get<PaginatedSuppliers>("/suppliers", { params });
  return data;
}

/** Fetch all suppliers without pagination — used for select dropdowns. */
export async function fetchAllSuppliers(): Promise<Supplier[]> {
  const { data } = await apiClient.get<PaginatedSuppliers>("/suppliers", {
    params: { page: 1, pageSize: 500 },
  });
  return data.data;
}

export async function fetchSupplier(id: number): Promise<Supplier> {
  const { data } = await apiClient.get<Supplier>(`/suppliers/${id}`);
  return data;
}

export async function createSupplier(input: CreateSupplierInput): Promise<Supplier> {
  const { data } = await apiClient.post<Supplier>("/suppliers", input);
  return data;
}

export async function updateSupplier(id: number, input: UpdateSupplierInput): Promise<Supplier> {
  const { data } = await apiClient.patch<Supplier>(`/suppliers/${id}`, input);
  return data;
}

export async function deleteSupplier(id: number): Promise<{ id: number; deleted: boolean; delinkedBatches: number; message: string }> {
  const { data } = await apiClient.delete(`/suppliers/${id}`);
  return data;
}
