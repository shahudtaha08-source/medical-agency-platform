import { apiClient } from "./api-client";
import type {
  Medicine,
  MedicineFilterOptions,
  MedicineQueryParams,
  PaginatedMedicines,
} from "@/types/medicine";

export async function fetchMedicines(params: MedicineQueryParams): Promise<PaginatedMedicines> {
  const { data } = await apiClient.get<PaginatedMedicines>("/medicines", { params });
  return data;
}

export async function fetchMedicineFilters(): Promise<MedicineFilterOptions> {
  const { data } = await apiClient.get<MedicineFilterOptions>("/medicines/filters");
  return data;
}

export async function fetchMedicine(id: number): Promise<Medicine> {
  const { data } = await apiClient.get<Medicine>(`/medicines/${id}`);
  return data;
}

export async function fetchMedicineAlternatives(id: number): Promise<PaginatedMedicines & { note?: string }> {
  const { data } = await apiClient.get(`/medicines/${id}/alternatives`, { params: { page: 1, pageSize: 10 } });
  return data;
}

export async function fetchMedicineVariants(id: number): Promise<PaginatedMedicines & { note?: string }> {
  const { data } = await apiClient.get(`/medicines/${id}/variants`, { params: { page: 1, pageSize: 10 } });
  return data;
}
