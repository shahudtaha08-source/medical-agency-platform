import { useQuery } from "@tanstack/react-query";
import {
  fetchMedicine,
  fetchMedicineAlternatives,
  fetchMedicineFilters,
  fetchMedicineVariants,
  fetchMedicines,
} from "@/services/medicines.service";
import type { MedicineQueryParams } from "@/types/medicine";

export function useMedicines(params: MedicineQueryParams) {
  return useQuery({
    queryKey: ["medicines", params],
    queryFn: () => fetchMedicines(params),
    placeholderData: (previousData) => previousData, // keep table stable while paginating
  });
}

export function useMedicineFilters() {
  return useQuery({
    queryKey: ["medicines", "filters"],
    queryFn: fetchMedicineFilters,
    staleTime: 5 * 60 * 1000,
  });
}

export function useMedicine(id: number | null) {
  return useQuery({
    queryKey: ["medicines", id],
    queryFn: () => fetchMedicine(id as number),
    enabled: id !== null,
  });
}

export function useMedicineAlternatives(id: number | null) {
  return useQuery({
    queryKey: ["medicines", id, "alternatives"],
    queryFn: () => fetchMedicineAlternatives(id as number),
    enabled: id !== null,
  });
}

export function useMedicineVariants(id: number | null) {
  return useQuery({
    queryKey: ["medicines", id, "variants"],
    queryFn: () => fetchMedicineVariants(id as number),
    enabled: id !== null,
  });
}
