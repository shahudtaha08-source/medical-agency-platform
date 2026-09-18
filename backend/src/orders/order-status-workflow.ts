import { OrderStatus } from "@prisma/client";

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