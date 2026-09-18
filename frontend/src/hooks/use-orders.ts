import { useQuery } from "@tanstack/react-query";
import { getOrder, getOrders } from "@/services/orders.service";
import type { StaffOrder } from "@/types/order";

export function useOrders(page: number, pageSize = 10) {
  return useQuery({
    queryKey: ["orders", page, pageSize],
    queryFn: () => getOrders<StaffOrder>(page, pageSize),
    placeholderData: (prev) => prev,
  });
}

export function useOrder(orderId: string) {
  return useQuery({
    queryKey: ["order", orderId],
    queryFn: () => getOrder<StaffOrder>(orderId),
    enabled: orderId.length > 0,
  });
}