import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getOrder, getOrders, updateOrderStatus } from "@/services/orders.service";
import type { OrderStatus, StaffOrder } from "@/types/order";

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

export function useUpdateOrderStatus(orderId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (status: OrderStatus) => updateOrderStatus(Number(orderId), status),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["order", orderId] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (error) => {
      const status = (error as { response?: { status?: number } } | undefined)?.response?.status;
      if (status === 409) {
        void queryClient.invalidateQueries({ queryKey: ["order", orderId] });
      }
    },
  });
}