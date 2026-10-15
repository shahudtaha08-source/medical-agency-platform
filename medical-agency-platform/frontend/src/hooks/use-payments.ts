import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getOrderPayment, initiateOrderPayment, refundOrderPayment, verifyOrderPayment } from "@/services/payments.service";
import type { RazorpayCheckoutResponse } from "@/types/payment";

/** GET /api/orders/:id/payment — the real server-side payment record. */
export function useOrderPayment(orderId: number | undefined) {
  return useQuery({
    queryKey: ["payment", orderId],
    queryFn: () => getOrderPayment(orderId as number),
    enabled: typeof orderId === "number" && orderId > 0,
  });
}

/** POST /api/orders/:id/payment — idempotent server-authoritative initiation.
 *  The amount is derived server-side; this mutation carries no payload. */
export function useInitiateOrderPayment(orderId: number | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => initiateOrderPayment(orderId as number),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["payment", orderId] });
    },
    onError: (error) => {
      const status = (error as { response?: { status?: number } } | undefined)?.response?.status;
      // 409 means the server state moved on (already paid / cancelled / past PENDING).
      if (status === 409) {
        void queryClient.invalidateQueries({ queryKey: ["payment", orderId] });
        void queryClient.invalidateQueries({ queryKey: ["order", String(orderId)] });
      }
    },
  });
}

/** POST /api/orders/:id/payment/verify — server-side signature verification of
 *  the Razorpay Checkout callback. Success means the BACKEND verified the
 *  signature; the UI then re-reads the server state instead of trusting the
 *  checkout handler's word. */
export function useVerifyOrderPayment(orderId: number | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (response: RazorpayCheckoutResponse) => verifyOrderPayment(orderId as number, response),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["payment", orderId] });
      void queryClient.invalidateQueries({ queryKey: ["order", String(orderId)] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (error) => {
      const status = (error as { response?: { status?: number } } | undefined)?.response?.status;
      if (status === 409 || status === 400) {
        void queryClient.invalidateQueries({ queryKey: ["payment", orderId] });
        void queryClient.invalidateQueries({ queryKey: ["order", String(orderId)] });
      }
    },
  });
}

/** POST /api/orders/:id/payment/refund — full refund of a SUCCEEDED Razorpay
 *  payment (STAFF/ADMIN via the shared OrderDetail). The mutation carries no
 *  payload; the backend derives the refund from the authoritative payment.
 *  No optimistic status is written — on success (or 409/400 divergence) the
 *  payment + order queries are invalidated so the UI re-renders from the
 *  server's authoritative state. */
export function useRefundOrderPayment(orderId: number | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => refundOrderPayment(orderId as number),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["payment", orderId] });
      void queryClient.invalidateQueries({ queryKey: ["order", String(orderId)] });
    },
    onError: (error) => {
      const status = (error as { response?: { status?: number } } | undefined)?.response?.status;
      if (status === 409 || status === 400) {
        void queryClient.invalidateQueries({ queryKey: ["payment", orderId] });
        void queryClient.invalidateQueries({ queryKey: ["order", String(orderId)] });
      }
    },
  });
}