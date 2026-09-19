import { OrderStatus } from "@prisma/client";

/**
 * Single source of truth for order status transitions.
 *
 * The matrix keeps CANCELLED edges because cancellation eligibility
 * (`isCancellable`) is derived from it — the dedicated cancel operation
 * (PATCH /api/orders/:id/cancel → cancelOrder()) is what may land on
 * CANCELLED. The GENERIC status mutation path (PATCH /api/orders/:id/status →
 * OrdersService.updateStatus) rejects a CANCELLED target explicitly with 409,
 * so cancellation can never bypass inventory restoration.
 */
export const ORDER_STATUS_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  [OrderStatus.PENDING]: [OrderStatus.CONFIRMED, OrderStatus.CANCELLED],
  [OrderStatus.CONFIRMED]: [OrderStatus.PROCESSING, OrderStatus.CANCELLED],
  [OrderStatus.PROCESSING]: [OrderStatus.READY, OrderStatus.CANCELLED],
  [OrderStatus.READY]: [OrderStatus.COMPLETED, OrderStatus.CANCELLED],
  [OrderStatus.COMPLETED]: [],
  [OrderStatus.CANCELLED]: [],
};

export function isAllowedTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

/**
 * Whether a status is still cancellable — derived from the single transition
 * matrix so cancellation eligibility can never drift from the workflow.
 * True for PENDING, CONFIRMED, PROCESSING, READY; false for COMPLETED and
 * CANCELLED.
 */
export function isCancellable(status: OrderStatus): boolean {
  return isAllowedTransition(status, OrderStatus.CANCELLED);
}