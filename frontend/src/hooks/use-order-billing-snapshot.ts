import { useQuery } from "@tanstack/react-query";
import { fetchOrderBillingSnapshot } from "@/services/order-billing-snapshot.service";

/**
 * The immutable billing snapshot for an order (null when none is created yet).
 * Read-only, STAFF/ADMIN surface only — used by the order detail page.
 */
export function useOrderBillingSnapshot(orderId: string) {
  return useQuery({
    queryKey: ["order", orderId, "billing-snapshot"],
    queryFn: () => fetchOrderBillingSnapshot(Number(orderId)),
    enabled: orderId.length > 0,
    retry: false,
  });
}