import type { OrderStatus } from "@/types/order";

export const fmtINR = (value: string) =>
  "₹" + Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const fmtDate = (value: string) =>
  new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

export type OrderStatusVariant = "default" | "secondary" | "outline" | "success" | "warning" | "destructive";

export function orderStatusVariant(status: OrderStatus): OrderStatusVariant {
  if (status === "DELIVERED") return "success";
  if (status === "CANCELLED") return "destructive";
  if (status === "PENDING") return "warning";
  return "secondary";
}