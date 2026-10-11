import { useQuery } from "@tanstack/react-query";
import { fetchInvoiceRegister, fetchUnifiedInvoiceRegister } from "@/services/invoice.service";
import type { InvoiceRegisterQuery, UnifiedInvoiceRegisterQuery } from "@/types/invoice";

/**
 * The STAFF/ADMIN invoice register (Phase 5.11). Read-only; the query key
 * includes every filter so the list refetches whenever pagination or a filter
 * changes. 403/401 are surfaced by the apiClient interceptor (the register is
 * never rendered for customers because the route is staff/admin-only).
 */
export function useInvoiceRegister(query: InvoiceRegisterQuery) {
  return useQuery({
    queryKey: ["invoice-register", query],
    queryFn: () => fetchInvoiceRegister(query),
    retry: false,
  });
}

/**
 * The STAFF/ADMIN unified document register (Phase 1.2). Read-only; the query
 * key includes every filter so the timeline refetches on any change. Same
 * auth semantics as the invoice register.
 */
export function useUnifiedInvoiceRegister(query: UnifiedInvoiceRegisterQuery) {
  return useQuery({
    queryKey: ["unified-invoice-register", query],
    queryFn: () => fetchUnifiedInvoiceRegister(query),
    retry: false,
  });
}