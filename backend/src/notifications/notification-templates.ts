import { NotificationEventType } from "@prisma/client";

/**
 * Notification message templates.
 *
 * Pure, deterministic text builders — no data access, no clock, no money math.
 * They receive only values the caller has already read from stored rows, and
 * they never invent a fact (no faked tracking number, no assumed amount). The
 * amount, when present, is the stored total as a fixed string.
 */

export interface OrderMessageContext {
  orderId: number;
  customerName?: string | null;
  amount?: string | null;
}

export interface BillMessageContext {
  documentNumber: string;
  amount?: string | null;
}

const ORDER_EVENT_SUBJECTS: Record<
  NotificationEventType,
  (orderId: number) => string
> = {
  ORDER_ACCEPTED: (id) => `Order #${id} accepted`,
  PAYMENT_SUCCESSFUL: (id) => `Payment received for order #${id}`,
  PICK_AND_PACK_UPDATED: (id) => `Order #${id} is being packed`,
  READY_TO_DISPATCH: (id) => `Order #${id} is ready to dispatch`,
  SHIPPED: (id) => `Order #${id} has shipped`,
  OUT_FOR_DELIVERY: (id) => `Order #${id} is out for delivery`,
  DELIVERED: (id) => `Order #${id} delivered`,
  ORDER_CANCELLED: (id) => `Order #${id} cancelled`,
  BILL_READY: (id) => `Bill ready for order #${id}`,
};

const ORDER_EVENT_BODIES: Record<
  NotificationEventType,
  (ctx: OrderMessageContext) => string
> = {
  ORDER_ACCEPTED: (c) => `Your order #${c.orderId} has been accepted and is being processed.`,
  PAYMENT_SUCCESSFUL: (c) =>
    `We have received the payment for order #${c.orderId}${suffix(c.amount)}.`,
  PICK_AND_PACK_UPDATED: (c) => `Your order #${c.orderId} is being picked and packed.`,
  READY_TO_DISPATCH: (c) => `Your order #${c.orderId} is ready to be dispatched.`,
  SHIPPED: (c) => `Your order #${c.orderId} has been shipped.`,
  OUT_FOR_DELIVERY: (c) => `Your order #${c.orderId} is out for delivery.`,
  DELIVERED: (c) => `Your order #${c.orderId} has been delivered.`,
  ORDER_CANCELLED: (c) => `Your order #${c.orderId} has been cancelled.`,
  BILL_READY: (c) => `The bill for your order #${c.orderId} is ready.`,
};

function suffix(amount?: string | null): string {
  return amount ? ` of ₹${amount}` : "";
}

export function orderEventMessage(
  eventType: NotificationEventType,
  ctx: OrderMessageContext,
): { subject: string; body: string } {
  return {
    subject: ORDER_EVENT_SUBJECTS[eventType](ctx.orderId),
    body: ORDER_EVENT_BODIES[eventType](ctx),
  };
}

export function billReadyMessage(ctx: BillMessageContext): { subject: string; body: string } {
  return {
    subject: `Bill ${ctx.documentNumber}`,
    body: `Your bill ${ctx.documentNumber} is ready${suffix(ctx.amount)}.`,
  };
}
