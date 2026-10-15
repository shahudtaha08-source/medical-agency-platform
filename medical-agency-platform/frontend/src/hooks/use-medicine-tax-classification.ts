import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  fetchMedicineTaxClassification,
  updateMedicineTaxClassification,
} from "@/services/medicine-tax-classification.service";
import type { UpdateMedicineTaxClassificationInput } from "@/types/medicine-tax-classification";

/**
 * Medicine Tax Classification hooks (Phase 5.4).
 *
 * Used ONLY inside the Staff/Admin medicine detail experience — the customer
 * catalog has its own drawer and never loads these.
 */
export function useMedicineTaxClassification(medicineId: number | null) {
  return useQuery({
    queryKey: ["medicine-tax-classification", medicineId],
    queryFn: () => fetchMedicineTaxClassification(medicineId as number),
    enabled: medicineId !== null,
    retry: false,
  });
}

export function useUpdateMedicineTaxClassification(medicineId: number | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateMedicineTaxClassificationInput) =>
      updateMedicineTaxClassification(medicineId as number, input),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: ["medicine-tax-classification", medicineId] }),
  });
}