import { useQuery } from "@tanstack/react-query";
import { fetchOrderCreditNote } from "@/services/credit-note.service";

/**
 * The immutable credit note for an order (null when one has not been issued).
 * Read-only — used on the Staff/Admin order detail page and the customer's
 * own order page. The credit note is a verbatim copy of the frozen invoice's
 * values and is never recalculated client-side.
 */
export function useCreditNote(orderId: string) {
  return useQuery({
    queryKey: ["order", orderId, "credit-note"],
    queryFn: () => fetchOrderCreditNote(Number(orderId)),
    enabled: orderId.length > 0,
    retry: false,
  });
}