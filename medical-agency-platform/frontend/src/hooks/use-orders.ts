import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cancelOrder, getOrder, getOrders, updateOrderStatus } from "@/services/orders.service";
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

/** Dedicated cancellation mutation — hits PATCH /api/orders/:id/cancel and
 *  reconciles order detail + list on success. On 409 the server state may have
 *  diverged (already cancelled / non-cancellable / concurrent change), so
 *  refetch both so the UI converges on the server's authoritative status. */
export function useCancelOrder(orderId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => cancelOrder(Number(orderId)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["order", orderId] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (error) => {
      const status = (error as { response?: { status?: number } } | undefined)?.response?.status;
      if (status === 409) {
        void queryClient.invalidateQueries({ queryKey: ["order", orderId] });
        void queryClient.invalidateQueries({ queryKey: ["orders"] });
      }
    },
  });
}