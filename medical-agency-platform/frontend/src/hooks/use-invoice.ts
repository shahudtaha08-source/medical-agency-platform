import { useQuery } from "@tanstack/react-query";
import { fetchInvoiceById, fetchOrderInvoice } from "@/services/invoice.service";

/**
 * The immutable GST invoice for an order (null when none is created yet).
 * Read-only — used on the Staff/Admin order detail page and the customer's
 * own order page. The invoice is never recalculated client-side.
 */
export function useInvoice(orderId: string) {
  return useQuery({
    queryKey: ["order", orderId, "invoice"],
    queryFn: () => fetchOrderInvoice(Number(orderId)),
    enabled: orderId.length > 0,
    retry: false,
  });
}

/**
 * One frozen invoice by its own id (Phase 1.3). Used by the register's
 * print/reprint view. STAFF/ADMIN only; disabled until an id is selected.
 */
export function useInvoiceById(id: number | null) {
  return useQuery({
    queryKey: ["invoice", id],
    queryFn: () => fetchInvoiceById(id as number),
    enabled: id !== null,
    retry: false,
  });
}