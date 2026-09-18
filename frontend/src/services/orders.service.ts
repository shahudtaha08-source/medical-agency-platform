import { apiClient } from "./api-client";
import type { Order, OrdersResponse } from "@/types/order";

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