import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createOfflineSale,
  fetchOfflineSale,
  fetchOfflineSales,
  voidOfflineSale,
} from "@/services/offline-sales.service";
import type {
  CreateOfflineSaleInput,
  OfflineSaleQueryParams,
} from "@/types/offline-sale";

/** Every counter-sale cache is keyed under this root. */
const OFFLINE_SALES = "offline-sales";

export function useOfflineSales(params: OfflineSaleQueryParams) {
  return useQuery({
    queryKey: [OFFLINE_SALES, "list", params],
    queryFn: () => fetchOfflineSales(params),
    placeholderData: (prev) => prev,
  });
}

export function useOfflineSale(id: number | null) {
  return useQuery({
    queryKey: [OFFLINE_SALES, "detail", id],
    queryFn: () => fetchOfflineSale(id as number),
    enabled: id != null,
  });
}

function useInvalidateOfflineSales() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: [OFFLINE_SALES] });
    // A counter sale writes real stock, so anything derived from availability
    // (the shop catalog, inventory, movements) must be refetched too.
    qc.invalidateQueries({ queryKey: ["shop-catalog"] });
    qc.invalidateQueries({ queryKey: ["shop-medicines"] });
    qc.invalidateQueries({ queryKey: ["inventory"] });
    qc.invalidateQueries({ queryKey: ["stock-movements"] });
    qc.invalidateQueries({ queryKey: ["traceability"] });
  };
}

export function useCreateOfflineSale() {
  const invalidate = useInvalidateOfflineSales();
  return useMutation({
    mutationFn: (input: CreateOfflineSaleInput) => createOfflineSale(input),
    onSuccess: invalidate,
  });
}

export function useVoidOfflineSale(id: number) {
  const invalidate = useInvalidateOfflineSales();
  return useMutation({
    mutationFn: (reason?: string) => voidOfflineSale(id, reason),
    onSuccess: invalidate,
  });
}
