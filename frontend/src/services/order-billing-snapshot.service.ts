import { apiClient } from "./api-client";
import type { OrderBillingSnapshot } from "@/types/order-billing-snapshot";

/**
 * Order Billing Snapshot API (Phase 5.5).
 *
 * GET /api/orders/:orderId/billing-snapshot — READ-ONLY and STAFF/ADMIN-only.
 * Snapshots are created internally by the backend service; there is NO create
 * or edit endpoint and nothing this client can mutate. Used only on the
 * Staff/Admin order detail page for future-invoice verification — never on
 * customer screens.
 */
export async function fetchOrderBillingSnapshot(
  orderId: number,
): Promise<OrderBillingSnapshot | null> {
  const { data } = await apiClient.get<OrderBillingSnapshot | null>(
    `/orders/${orderId}/billing-snapshot`,
  );
  return data;
}

/** Human-safe message for a snapshot API error (never leaks details). */
export function orderBillingSnapshotError(err: unknown): string {
  const status = (err as { response?: { status?: number } } | undefined)?.response?.status;
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "Only staff and admins can view billing snapshots.";
  if (status === 404) return "This order no longer exists.";
  return "Could not load the billing snapshot. Please try again.";
}