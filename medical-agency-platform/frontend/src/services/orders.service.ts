import { apiClient } from "./api-client";
import type { Order, OrderStatus, OrdersResponse, StaffOrder } from "@/types/order";

export async function createOrder(): Promise<Order> {
  const { data } = await apiClient.post<Order>("/orders", {});
  return data;
}

export async function getOrders<T extends Order = Order>(page = 1, pageSize = 10): Promise<OrdersResponse<T>> {
  const { data } = await apiClient.get<OrdersResponse<T>>("/orders", { params: { page, pageSize } });
  return data;
}

export async function getOrder<T extends Order = Order>(orderId: string): Promise<T> {
  const { data } = await apiClient.get<T>(`/orders/${encodeURIComponent(orderId)}`);
  return data;
}

export async function updateOrderStatus(orderId: number, status: OrderStatus): Promise<StaffOrder> {
  const { data } = await apiClient.patch<StaffOrder>(`/orders/${encodeURIComponent(String(orderId))}/status`, { status });
  return data;
}

/** Cancels via the authoritative backend cancellation endpoint (no body — the
 *  server restores inventory atomically). NEVER send CANCELLED through the
 *  generic status endpoint. */
export async function cancelOrder(orderId: number): Promise<StaffOrder> {
  const { data } = await apiClient.patch<StaffOrder>(`/orders/${encodeURIComponent(String(orderId))}/cancel`);
  return data;
}

export function customerSafeOrderError(error: unknown): string {
  const status = (error as { response?: { status?: number } } | undefined)?.response?.status;
  if (status === 401) return "Please sign in to continue.";
  if (status === 403) return "You do not have permission to view orders.";
  if (status === 404) return "That order could not be found.";
  if (status === 400) return "Your cart could not be ordered. Review availability and try again.";
  return "Unable to load orders right now. Please try again.";
}

export function orderError(error: unknown): string {
  return customerSafeOrderError(error);
}

export function orderStatusError(error: unknown): string {
  const status = (error as { response?: { status?: number } } | undefined)?.response?.status;
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "You do not have permission to update order status.";
  if (status === 404) return "That order could not be found. It may have been removed.";
  if (status === 409) return "This order was changed elsewhere. Reloading the latest status.";
  if (status === 400) return "That status change is not allowed. Refresh and try again.";
  return "Could not update the order status. Please try again.";
}

export function orderCancelError(error: unknown): string {
  const status = (error as { response?: { status?: number } } | undefined)?.response?.status;
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "You do not have permission to cancel orders.";
  if (status === 404) return "That order could not be found. It may have been removed.";
  if (status === 409) return "This order changed before cancellation could complete. Refreshing the order…";
  if (status === 400) return "This order cannot be cancelled right now. Refresh and try again.";
  return "Could not cancel the order. Please try again.";
}