"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PaymentCheckout } from "@/components/orders/payment-checkout";
import { OrderInvoiceSection } from "@/components/orders/order-invoice";
import { OrderCreditNoteSection } from "@/components/orders/order-credit-note";
import { customerSafeOrderError, getOrder } from "@/services/orders.service";
import type { Order } from "@/types/order";

const fmtINR = (value: string) => "₹" + Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (value: string) => new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
const statusVariant = (status: Order["status"]): "default" | "secondary" | "success" | "warning" | "destructive" => {
  if (status === "COMPLETED") return "success";
  if (status === "CANCELLED") return "destructive";
  if (status === "PENDING") return "warning";
  return "secondary";
};

export default function OrderDetailPage() {
  const params = useParams<{ id: string }>();
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!params.id) return;
    getOrder(params.id)
      .then(setOrder)
      .catch((requestError) => setError(customerSafeOrderError(requestError)))
      .finally(() => setLoading(false));
  }, [params.id]);

  if (loading) {
    return <div className="mx-auto max-w-4xl py-10 text-sm text-muted-foreground">Loading order…</div>;
  }

  if (error || !order) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <Button asChild variant="ghost" className="-ml-3">
          <Link href="/customer/orders">
            <ArrowLeft size={16} /> Back to orders
          </Link>
        </Button>
        <div role="alert" className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          <AlertTriangle size={16} /> {error ?? "That order could not be found."}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <Button asChild variant="ghost" className="mb-2 -ml-3">
          <Link href="/customer/orders">
            <ArrowLeft size={16} /> Back to orders
          </Link>
        </Button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold">Order #{order.orderId}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{fmtDate(order.createdAt)}</p>
          </div>
          <Badge variant={statusVariant(order.status)}>{order.status}</Badge>
        </div>
      </div>

      <PaymentCheckout orderId={order.orderId} orderStatus={order.status} />

      <OrderInvoiceSection orderId={order.orderId.toString()} />

      <OrderCreditNoteSection orderId={order.orderId.toString()} />

      <div className="rounded-xl border bg-card px-4">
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
      </div>

      <div className="flex justify-end rounded-xl border bg-card p-4">
        <div className="flex w-full max-w-xs justify-between font-semibold">
          <span>Subtotal</span>
          <span>{fmtINR(order.subtotal)}</span>
        </div>
      </div>
    </div>
  );
}