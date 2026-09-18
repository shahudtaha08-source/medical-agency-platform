"use client";

import { useState } from "react";
import { ArrowRight, Loader2, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useUpdateOrderStatus } from "@/hooks/use-orders";
import { orderStatusError } from "@/services/orders.service";
import type { OrderStatus, StaffOrder } from "@/types/order";
import { fmtStatus, NEXT_ORDER_STATUSES, orderStatusVariant } from "./order-format";

export function OrderStatusControl({ order }: { order: StaffOrder }) {
  const [target, setTarget] = useState<OrderStatus | null>(null);
  const mutation = useUpdateOrderStatus(String(order.orderId));

  const isTerminal = order.status === "COMPLETED" || order.status === "CANCELLED";
  const isPending = mutation.isPending;
  const showConfirmation = target !== null && target !== order.status;

  const close = () => setTarget(null);

  const confirm = () => {
    if (target) mutation.mutate(target);
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">Order status</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">Current status</span>
          <Badge variant={orderStatusVariant(order.status)}>{fmtStatus(order.status)}</Badge>
        </div>

        {isTerminal ? (
          <p className="text-xs text-muted-foreground">
            {order.status === "CANCELLED"
              ? "This order was cancelled and is now locked. The status cannot be changed."
              : "This order is completed and is now locked. The status cannot be changed."}
          </p>
        ) : (
          <div className="space-y-2">
            {!showConfirmation && (
              <>
                <p className="text-muted-foreground">Move order to</p>
                <div className="flex flex-wrap gap-2">
                  {NEXT_ORDER_STATUSES[order.status].map((next) => (
                    <Button key={next} variant="outline" size="sm" onClick={() => setTarget(next)} disabled={isPending}>
                      {fmtStatus(next)}
                    </Button>
                  ))}
                </div>
              </>
            )}

            {showConfirmation && target && (
              <div
                className={`space-y-3 rounded-lg border p-3 ${
                  target === "CANCELLED" ? "border-destructive/40 bg-destructive/5" : "border-border bg-muted/40"
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={orderStatusVariant(order.status)}>{fmtStatus(order.status)}</Badge>
                  <ArrowRight size={14} className="text-muted-foreground" />
                  <Badge variant={orderStatusVariant(target)}>{fmtStatus(target)}</Badge>
                </div>
                {target === "CANCELLED" && (
                  <p className="flex items-start gap-2 text-xs text-destructive">
                    <ShieldAlert size={14} className="mt-0.5 shrink-0" />
                    Cancelling is final — this order will be locked and can never move to another status again.
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="ghost" size="sm" onClick={close} disabled={isPending}>
                    Cancel
                  </Button>
                  <Button
                    variant={target === "CANCELLED" ? "destructive" : "default"}
                    size="sm"
                    onClick={confirm}
                    disabled={isPending}
                  >
                    {isPending ? (
                      <>
                        <Loader2 size={14} className="animate-spin" /> Updating…
                      </>
                    ) : (
                      <>Confirm {fmtStatus(target)}</>
                    )}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {mutation.isError && (
          <div
            role="alert"
            className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            <ShieldAlert size={14} className="shrink-0" />
            {orderStatusError(mutation.error)}
          </div>
        )}
      </CardContent>
    </Card>
  );
}