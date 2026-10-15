import type { OrderStatus } from "@/types/order";
import type { PaymentStatus } from "@/types/payment";

export const fmtINR = (value: string) =>
  "₹" + Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const fmtDate = (value: string) =>
  new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

export type OrderStatusVariant = "default" | "secondary" | "outline" | "success" | "warning" | "destructive";

export function orderStatusVariant(status: OrderStatus): OrderStatusVariant {
  if (status === "COMPLETED") return "success";
  if (status === "CANCELLED") return "destructive";
  if (status === "PENDING") return "warning";
  if (status === "CONFIRMED") return "default";
  if (status === "PROCESSING") return "secondary";
  return "outline";
}

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING: "Pending",
  CONFIRMED: "Confirmed",
  PROCESSING: "Processing",
  READY: "Ready",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

export const fmtStatus = (status: OrderStatus) => ORDER_STATUS_LABELS[status] ?? status;

/**
 * UI presentation of the backend's controlled status workflow (UX only —
 * the backend authoritatively validates every transition server-side).
 *
 * CANCELLED is deliberately absent: cancellation restores inventory and is a
 * separate, explicitly-confirmed action (PATCH /api/orders/:id/cancel), never
 * an ordinary status transition.
 */
export const NEXT_ORDER_STATUSES: Record<OrderStatus, readonly OrderStatus[]> = {
  PENDING: ["CONFIRMED"],
  CONFIRMED: ["PROCESSING"],
  PROCESSING: ["READY"],
  READY: ["COMPLETED"],
  COMPLETED: [],
  CANCELLED: [],
};

/** Statuses the backend allows cancelling (mirrors the backend's isCancellable). */
export const CANCELLABLE_ORDER_STATUSES: readonly OrderStatus[] = [
  "PENDING",
  "CONFIRMED",
  "PROCESSING",
  "READY",
];

export function isCancellableOrderStatus(status: OrderStatus): boolean {
  return CANCELLABLE_ORDER_STATUSES.includes(status);
}

/* --- Payment presentation (Staff/Admin) --- */

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  PENDING: "Pending",
  PROCESSING: "Processing",
  SUCCEEDED: "Succeeded",
  FAILED: "Failed",
  CANCELLED: "Cancelled",
  REFUNDED: "Refunded",
};

export const fmtPaymentStatus = (status: PaymentStatus) => PAYMENT_STATUS_LABELS[status] ?? status;

export function paymentStatusVariant(status: PaymentStatus): OrderStatusVariant {
  if (status === "SUCCEEDED") return "success";
  if (status === "FAILED" || status === "CANCELLED") return "destructive";
  if (status === "REFUNDED") return "warning";
  return "secondary";
}