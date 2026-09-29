import type {
  MovementEvent,
  TraceabilityStockStatus,
} from "@/types/traceability";

export const fmtINR = (value: number | null | undefined) =>
  value == null
    ? "—"
    : "₹" +
      Number(value).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });

export const fmtDate = (value: string | null | undefined) =>
  value
    ? new Date(value).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "—";

export const fmtDateTime = (value: string | null | undefined) =>
  value
    ? new Date(value).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

type BadgeVariant = "default" | "secondary" | "outline" | "success" | "warning" | "destructive";

export const STOCK_STATUS_META: Record<
  TraceabilityStockStatus,
  { label: string; variant: BadgeVariant }
> = {
  IN_STOCK: { label: "In stock", variant: "success" },
  LOW_STOCK: { label: "Low stock", variant: "warning" },
  SOLD_OUT: { label: "Sold out", variant: "secondary" },
  EXPIRED: { label: "Expired", variant: "destructive" },
  EXPIRING_SOON: { label: "Expiring soon", variant: "warning" },
};

export const MOVEMENT_EVENT_META: Record<
  MovementEvent,
  { label: string; variant: BadgeVariant }
> = {
  RECEIPT_POSTED: { label: "Receipt posted", variant: "success" },
  STOCK_IN: { label: "Stock in", variant: "success" },
  STOCK_OUT: { label: "Stock out", variant: "warning" },
  SOLD_ONLINE: { label: "Sold online", variant: "default" },
  SOLD_OFFLINE: { label: "Sold at counter", variant: "default" },
  SALE_VOIDED: { label: "Sale voided", variant: "destructive" },
  ORDER_CANCELLED: { label: "Order cancelled", variant: "destructive" },
  ADJUSTMENT: { label: "Adjustment", variant: "secondary" },
  MOVEMENT: { label: "Movement", variant: "secondary" },
};

/** Expiry tone used by the ledger's expiry cell. */
export function expiryTone(daysToExpiry: number): BadgeVariant {
  if (daysToExpiry < 0) return "destructive";
  if (daysToExpiry <= 90) return "warning";
  return "success";
}
