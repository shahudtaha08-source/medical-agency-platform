import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createSupplier,
  deleteSupplier,
  fetchAllSuppliers,
  fetchSuppliers,
  updateSupplier,
} from "@/services/suppliers.service";
import type { CreateSupplierInput, UpdateSupplierInput } from "@/types/supplier";

export function useSuppliers(page: number, pageSize = 20, search?: string) {
  return useQuery({
    queryKey: ["suppliers", page, pageSize, search],
    queryFn: () => fetchSuppliers({ page, pageSize, search }),
    placeholderData: (prev) => prev,
  });
}

/** All suppliers for select dropdowns (up to 500). */
export function useAllSuppliers() {
  return useQuery({
    queryKey: ["suppliers-all"],
    queryFn: fetchAllSuppliers,
    staleTime: 30_000,
  });
}

function useInvalidateSuppliers() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["suppliers"] });
    qc.invalidateQueries({ queryKey: ["suppliers-all"] });
  };
}

export function useCreateSupplier() {
  const invalidate = useInvalidateSuppliers();
  return useMutation({
    mutationFn: (input: CreateSupplierInput) => createSupplier(input),
    onSuccess: invalidate,
  });
}

export function useUpdateSupplier(id: number) {
  const invalidate = useInvalidateSuppliers();
  return useMutation({
    mutationFn: (input: UpdateSupplierInput) => updateSupplier(id, input),
    onSuccess: invalidate,
  });
}

export function useDeleteSupplier() {
  const invalidate = useInvalidateSuppliers();
  return useMutation({
    mutationFn: (id: number) => deleteSupplier(id),
    onSuccess: invalidate,
  });
}
