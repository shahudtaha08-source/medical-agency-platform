"use client";

import { useState } from "react";
import { AlertTriangle, CreditCard, Loader2, RotateCcw, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useOrderPayment, useRefundOrderPayment } from "@/hooks/use-payments";
import { refundError } from "@/services/payments.service";
import type { StaffOrder } from "@/types/order";
import { fmtDate, fmtINR, fmtPaymentStatus, paymentStatusVariant } from "./order-format";

/**
 * Payment panel for STAFF/ADMIN order detail.
 *
 * SHOWS the real server-side payment record (GET /api/orders/:id/payment):
 * status, provider, amount, currency, provider payment/order ids and the
 * record timestamps. No payment yet -> an explicit "not initiated" state,
 * never a fabricated one.
 *
 * REFUND (Phase 4.3) — a destructive, explicitly-confirmed action, kept
 * separate from status transitions like cancellation. Eligibility mirrors the
 * backend: only a SUCCEEDED Razorpay payment can be refunded. The request
 * embeds NO fields — the backend derives the full refund from the authoritative
 * Payment.amount. The UI writes no optimistic state: after the mutation
 * (or a 409/400 divergence) the payment + order queries are invalidated and
 * this panel re-renders from the SERVER's authoritative status.
 *
 * Only ever rendered through the shared OrderDetail (Staff + Admin routes);
 * customer order pages render PaymentCheckout instead and never reach here.
 */
export function OrderPaymentControl({ order }: { order: StaffOrder }) {
  const [confirming, setConfirming] = useState(false);
  const paymentQuery = useOrderPayment(order.orderId);
  const refund = useRefundOrderPayment(order.orderId);

  const payment = paymentQuery.data;
  const waiting = paymentQuery.isLoading;
  const refunding = refund.isPending;

  const refundable = payment?.provider === "RAZORPAY" && payment.status === "SUCCEEDED";

  const close = () => {
    if (refunding) return;
    setConfirming(false);
    refund.reset();
  };

  const confirm = () => {
    if (refunding) return;
    refund.mutate(undefined, {
      onSuccess: () => {
        setConfirming(false);
        refund.reset();
      },
    });
  };

  const renderInfoRow = (label: string, value: string) => (
    <div className="flex items-start justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  );

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <CreditCard size={16} className="text-muted-foreground" />
          Payment
          <ShieldCheck size={15} className="text-muted-foreground/50" aria-label="Verified server-side" />
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {waiting && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Loader2 size={14} className="animate-spin" /> Loading payment state…
          </p>
        )}

        {!waiting && !payment && !paymentQuery.isError && (
          <p className="text-muted-foreground">No payment has been initiated for this order.</p>
        )}

        {!waiting && payment && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={paymentStatusVariant(payment.status)}>{fmtPaymentStatus(payment.status)}</Badge>
              <span className="text-xs text-muted-foreground">
                {payment.provider === "RAZORPAY" ? "Razorpay" : payment.provider}
              </span>
            </div>
            {renderInfoRow("Amount", fmtINR(payment.amount))}
            {renderInfoRow("Currency", payment.currency)}
            {payment.providerPaymentId && renderInfoRow("Payment ID", payment.providerPaymentId)}
            {payment.providerOrderId && renderInfoRow("Gateway order ID", payment.providerOrderId)}
            {payment.providerRefundId && renderInfoRow("Refund ID", payment.providerRefundId)}
            {payment.refundAmount && renderInfoRow("Refunded amount", fmtINR(payment.refundAmount))}
            {payment.refundCurrency && renderInfoRow("Refund currency", payment.refundCurrency)}
            {payment.refundedAt && renderInfoRow("Refunded at", fmtDate(payment.refundedAt))}
            {renderInfoRow("Created", fmtDate(payment.createdAt))}
            {renderInfoRow("Updated", fmtDate(payment.updatedAt))}
          </div>
        )}

        {!waiting && payment?.status === "REFUNDED" && (
          <p className="rounded-lg border border-amber-500/40 bg-amber-50/60 px-3 py-2 text-xs text-muted-foreground dark:bg-amber-950/30">
            This payment has been fully refunded to the customer.
          </p>
        )}

        {!waiting && payment && payment.provider !== "RAZORPAY" && (
          <p className="text-xs text-muted-foreground">
            This order was not paid through Razorpay and cannot be refunded here.
          </p>
        )}

        {!waiting && refundable && !confirming && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/20 bg-card py-2 pl-3 pr-2">
            <p className="text-muted-foreground">Refund this payment to the customer.</p>
            <Button variant="destructive" size="sm" onClick={() => setConfirming(true)} disabled={refunding}>
              <RotateCcw size={14} /> Refund Payment
            </Button>
          </div>
        )}

        {!waiting && refundable && confirming && (
          <div className="space-y-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
            <p className="font-medium">
              Refund {fmtINR(payment!.amount)} to the customer?
            </p>
            <p className="text-xs text-muted-foreground">
              This will refund the full amount of this order back through Razorpay (
              {payment!.provider === "RAZORPAY" ? "payment processed by Razorpay" : payment!.provider}). This
              action cannot be undone.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="destructive" size="sm" onClick={confirm} disabled={refunding}>
                {refunding ? (
                  <>
                    <Loader2 size={14} className="animate-spin" /> Processing refund…
                  </>
                ) : (
                  <>
                    <RotateCcw size={14} /> Confirm Refund
                  </>
                )}
              </Button>
              <Button variant="ghost" size="sm" onClick={close} disabled={refunding}>
                Cancel
              </Button>
            </div>
          </div>
        )}

        {!waiting && !refundable && payment && payment.status !== "REFUNDED" && (
          <p className="text-xs text-muted-foreground">
            Only a fully received Razorpay payment can be refunded.
          </p>
        )}

        {paymentQuery.isError && (
          <div role="alert" className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {refundError(paymentQuery.error)}
          </div>
        )}

        {refund.isError && (
          <div role="alert" className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {refundError(refund.error)}
          </div>
        )}
      </CardContent>
    </Card>
  );
}