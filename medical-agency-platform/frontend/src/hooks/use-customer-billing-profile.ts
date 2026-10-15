import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  fetchCustomerBillingProfile,
  updateCustomerBillingProfile,
} from "@/services/customer-billing-profile.service";
import type { UpdateCustomerBillingProfileInput } from "@/types/customer-billing-profile";

/** The authenticated customer's own billing profile (account identity + persisted row). */
export function useCustomerBillingProfile() {
  return useQuery({
    queryKey: ["customer-billing-profile"],
    queryFn: fetchCustomerBillingProfile,
    retry: false,
  });
}

export function useUpdateCustomerBillingProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateCustomerBillingProfileInput) =>
      updateCustomerBillingProfile(input),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: ["customer-billing-profile"] }),
  });
}