"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { AlertTriangle, ArrowLeft, Package } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useOrder } from "@/hooks/use-orders";
import { orderError } from "@/services/orders.service";
import { fmtDate, fmtINR, fmtStatus, orderStatusVariant } from "./order-format";
import { OrderCancelControl } from "./order-cancel-control";
import { OrderPaymentControl } from "./order-payment-control";
import { OrderStatusControl } from "./order-status-control";
import { OrderBillingSnapshotSection } from "./order-billing-snapshot";
import { OrderInvoiceSection } from "./order-invoice";
import { OrderCreditNoteSection } from "./order-credit-note";

export function OrderDetail({ basePath }: { basePath: string }) {
  const params = useParams<{ id: string }>();
  const { data: order, isLoading, isError, error } = useOrder(params.id ?? "");

  if (isLoading) {
    return <div className="mx-auto max-w-4xl py-10 text-sm text-muted-foreground">Loading order…</div>;
  }

  if (isError || !order) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <Button asChild variant="ghost" className="-ml-3">
          <Link href={basePath}>
            <ArrowLeft size={16} /> Back to orders
          </Link>
        </Button>
        <div role="alert" className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          <AlertTriangle size={16} /> {orderError(error)}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <Button asChild variant="ghost" className="mb-2 -ml-3">
          <Link href={basePath}>
            <ArrowLeft size={16} /> Back to orders
          </Link>
        </Button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold">Order #{order.orderId}</h1>
            <p className="mt-1 text-sm text-muted-foreground">Placed {fmtDate(order.createdAt)}</p>
          </div>
          <Badge variant={orderStatusVariant(order.status)}>{fmtStatus(order.status)}</Badge>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Customer</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <p className="font-medium">{order.customer.fullName || "—"}</p>
            <p className="text-muted-foreground">{order.customer.email}</p>
            {order.customer.phone && <p className="text-muted-foreground">{order.customer.phone}</p>}
            <p className="pt-1 text-xs text-muted-foreground">Customer ID #{order.customer.id}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Order ID</span>
              <span>#{order.orderId}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Placed</span>
              <span>{fmtDate(order.createdAt)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Status</span>
              <span>{fmtStatus(order.status)}</span>
            </div>
            <div className="flex justify-between border-t pt-2 font-semibold">
              <span>Subtotal</span>
              <span>{fmtINR(order.subtotal)}</span>
            </div>
          </CardContent>
        </Card>
      </div>

      <OrderStatusControl order={order} />

      <OrderPaymentControl order={order} />

      <OrderCancelControl order={order} />

      <OrderBillingSnapshotSection orderId={params.id ?? ""} />

      <OrderInvoiceSection orderId={params.id ?? ""} />

      <OrderCreditNoteSection orderId={params.id ?? ""} />

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Items</CardTitle>
          <p className="text-xs text-muted-foreground">
            Historical snapshots captured at order time — not current catalog prices.
          </p>
        </CardHeader>
        <CardContent className="px-4">
          {order.items.length === 0 && (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <Package size={24} className="text-muted-foreground" />
              <p className="text-sm text-muted-foreground">This order has no items.</p>
            </div>
          )}
          {order.items.map((item) => (
            <div
              key={item.orderItemId}
              className="flex flex-col gap-3 border-b py-4 last:border-b-0 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <p className="font-medium">{item.medicineName}</p>
                <p className="text-sm text-muted-foreground">{item.manufacturerName} · {item.packSize}</p>
                <p className="text-sm text-muted-foreground">Quantity: {item.quantity}</p>
              </div>
              <div className="text-left sm:text-right">
                <p className="font-semibold">{fmtINR(item.lineTotal)}</p>
                <p className="text-xs text-muted-foreground">{fmtINR(item.unitPrice)} each</p>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}