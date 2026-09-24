import { useQuery } from "@tanstack/react-query";
import { fetchPaymentRegister } from "@/services/payments.service";
import type { PaymentRegisterQuery } from "@/types/payment";

/**
 * The STAFF/ADMIN payment/refund reconciliation register (Phase 5.11).
 * Read-only; the query key includes every filter so the list refetches
 * whenever pagination or a filter changes. 403/401 are surfaced by the
 * apiClient interceptor (the register is never rendered for customers because
 * the route is staff/admin-only).
 */
export function usePaymentRegister(query: PaymentRegisterQuery) {
  return useQuery({
    queryKey: ["payment-register", query],
    queryFn: () => fetchPaymentRegister(query),
    retry: false,
  });
}