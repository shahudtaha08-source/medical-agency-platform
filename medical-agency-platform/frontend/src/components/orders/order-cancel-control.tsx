"use client";

import { useState } from "react";
import { Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useCancelOrder } from "@/hooks/use-orders";
import { orderCancelError } from "@/services/orders.service";
import type { StaffOrder } from "@/types/order";
import { isCancellableOrderStatus } from "./order-format";

/**
 * Cancellation control for STAFF/ADMIN order detail.
 *
 * Cancellation restores inventory on the backend (PATCH /api/orders/:id/cancel)
 * and is an explicitly-confirmed, destructive action — deliberately separate
 * from ordinary status transitions, which never include CANCELLED. Eligibility
 * mirrors the backend's isCancellable: PENDING, CONFIRMED, PROCESSING, READY.
 * Only the dedicated cancel endpoint is ever called; the UI never posts
 * CANCELLED through the generic status endpoint and never fabricates an
 * updated order — the server response drives the refetched state.
 */
export function OrderCancelControl({ order }: { order: StaffOrder }) {
  const [confirming, setConfirming] = useState(false);
  const mutation = useCancelOrder(String(order.orderId));

  const cancellable = isCancellableOrderStatus(order.status);
  const isPending = mutation.isPending;

  const close = () => {
    if (isPending) return;
    setConfirming(false);
    mutation.reset();
  };

  const confirm = () => {
    if (isPending) return;
    mutation.mutate(undefined, {
      onSuccess: () => {
        setConfirming(false);
        mutation.reset();
      },
    });
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">Cancellation</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {cancellable ? (
          confirming ? (
            <div className="space-y-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
              <p className="font-medium">Cancel Order #{order.orderId}?</p>
              <p className="text-xs text-muted-foreground">
                This will cancel the order and restore its reserved/deducted inventory quantities.
                This action cannot be undone.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="destructive" size="sm" onClick={confirm} disabled={isPending}>
                  {isPending ? (
                    <>
                      <Loader2 size={14} className="animate-spin" /> Cancelling…
                    </>
                  ) : (
                    "Cancel Order"
                  )}
                </Button>
                <Button variant="ghost" size="sm" onClick={close} disabled={isPending}>
                  Keep Order
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-muted-foreground">
                Cancel the order and restore its reserved inventory quantities.
              </p>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setConfirming(true)}
                disabled={isPending}
              >
                <XCircle size={14} /> Cancel Order
              </Button>
            </div>
          )
        ) : (
          <p className="text-xs text-muted-foreground">
            {order.status === "CANCELLED"
              ? "This order is already cancelled and its inventory was restored."
              : "This order is no longer cancellable."}
          </p>
        )}

        {mutation.isError && (
          <div
            role="alert"
            className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            <XCircle size={14} className="shrink-0" />
            {orderCancelError(mutation.error)}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
