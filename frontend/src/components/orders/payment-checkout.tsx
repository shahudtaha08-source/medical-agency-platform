"use client";

import { useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, CreditCard, Loader2, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useInitiateOrderPayment, useOrderPayment, useVerifyOrderPayment } from "@/hooks/use-payments";
import { paymentError } from "@/services/payments.service";
import type { PaymentStatus } from "@/types/payment";
import type { OrderStatus } from "@/types/order";

/**
 * Razorpay Checkout (Phase 4.2) — customer Pay-Now panel.
 *
 * SAFETY RULES the UI obeys:
 *   - The success badge below appears ONLY when the SERVER reports the payment
 *     SUCCEEDED (re-fetched after verification). The Razorpay checkout handler
 *     response is never shown as "paid" on its own — it is posted to the
 *     backend, which verifies the signature before the server state changes.
 *   - No amount, status, provider, or secret is ever computed or sent by this
 *     component. The backend derives the amount from the order and returns
 *     only the public key id + order id + paise amount.
 *   - Duplicate Pay-Now clicks are suppressed while initiation is pending.
 *   - Closing the modal (ondismiss) just resets the UI; it never claims a
 *     failure or success — the order stays PENDING until the server says so.
 */

export interface PaymentCheckoutProps {
  orderId: number;
  orderStatus: OrderStatus;
  customerName?: string | null;
  customerEmail?: string | null;
  customerPhone?: string | null;
}

/* --- Typings for the Razorpay checkout.js global (loaded at runtime). --- */
interface RazorpayResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}
interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description?: string;
  order_id: string;
  prefill?: { name?: string; email?: string; contact?: string };
  handler?: (response: RazorpayResponse) => void;
  modal?: { ondismiss?: () => void };
}
interface RazorpayInstance {
  open(): void;
  close(): void;
}
type RazorpayConstructor = new (options: RazorpayCheckoutOptions) => RazorpayInstance;

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

let checkoutScriptPromise: Promise<void> | null = null;

/** Load Razorpay's checkout.js exactly once, from the official CDN. */
function loadRazorpayScript(): Promise<void> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Checkout can only be opened in the browser."));
  }
  if (!checkoutScriptPromise) {
    checkoutScriptPromise = new Promise<void>((resolve, reject) => {
      if (window.document.querySelector("script[data-razorpay-checkout]")) {
        resolve();
        return;
      }
      const script = window.document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.async = true;
      script.dataset.razorpayCheckout = "loaded";
      script.onload = () => resolve();
      script.onerror = () => {
        checkoutScriptPromise = null;
        reject(new Error("The secure payment window could not be loaded."));
      };
      window.document.head.appendChild(script);
    });
  }
  return checkoutScriptPromise;
}

const STATUS_LABEL: Record<PaymentStatus, string> = {
  PENDING: "Payment pending",
  PROCESSING: "Payment being processed",
  SUCCEEDED: "Payment received",
  FAILED: "Payment failed",
  CANCELLED: "Payment cancelled",
  REFUNDED: "Payment refunded",
};

function statusVariant(status: PaymentStatus): "default" | "secondary" | "success" | "destructive" {
  if (status === "SUCCEEDED") return "success";
  if (status === "FAILED" || status === "CANCELLED") return "destructive";
  if (status === "REFUNDED") return "secondary";
  return "secondary";
}

export function PaymentCheckout({
  orderId,
  orderStatus,
  customerName,
  customerEmail,
  customerPhone,
}: PaymentCheckoutProps) {
  const paymentQuery = useOrderPayment(orderId);
  const initiate = useInitiateOrderPayment(orderId);
  const verify = useVerifyOrderPayment(orderId);

  const [uiError, setUiError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const paying = useRef(false);

  const payment = paymentQuery.data;
  const payableOrder = orderStatus === "PENDING";
  const waitingForServer = paymentQuery.isLoading;
  const busy = initiate.isPending || verify.isPending || paying.current;

  async function handleVerified(response: RazorpayResponse): Promise<void> {
    try {
      await verify.mutateAsync({
        razorpayOrderId: response.razorpay_order_id,
        razorpayPaymentId: response.razorpay_payment_id,
        razorpaySignature: response.razorpay_signature,
      });
      setUiError(null);
    } catch (err) {
      setUiError(paymentError(err));
    }
    // The verify mutation invalidates the payment + order queries, so the UI
    // re-renders from the SERVER's authoritative state (never from the modal).
  }

  async function handlePayNow(): Promise<void> {
    // React-query's isLoading/isPending flags plus this ref make double clicks
    // (or Enter-repeat) harmless: initiation is a single idempotent request.
    if (paying.current || busy) return;
    paying.current = true;
    setDismissed(false);
    setUiError(null);
    try {
      // 1. Server-authoritative initiation — idempotent; gives us the public
      //    key id, the server-created Razorpay order id and the exact paise amount.
      let current = payment;
      if (!current?.checkout) {
        current = await initiate.mutateAsync();
      }
      const checkout = current?.checkout;
      if (!checkout) {
        setUiError("This order is not payable right now. Refresh to see its current state.");
        return;
      }

      // 2. Open Razorpay Checkout with ONLY customer-safe, server data.
      await loadRazorpayScript();
      if (!window.Razorpay) {
        setUiError("The secure payment window could not be opened. Please try again.");
        return;
      }
      const razorpay = new window.Razorpay({
        key: checkout.keyId,
        amount: checkout.amountPaise,
        currency: checkout.currency,
        name: "Shree Mayur Medical",
        description: `Order #${orderId}`,
        order_id: checkout.orderId,
        prefill: {
          name: customerName ?? undefined,
          email: customerEmail ?? undefined,
          contact: customerPhone ?? undefined,
        },
        modal: {
          // User closed the window — no success, no failure. Server state wins.
          ondismiss: () => setDismissed(true),
        },
        handler: (response) => {
          void handleVerified(response);
        },
      });
      razorpay.open();
    } catch (err) {
      // Reasonable: Razorpay unconfigured (503), cancelled/completed order
      // (409), initiation failure — the server never got a fabricated success.
      setUiError(paymentError(err));
    } finally {
      paying.current = false;
    }
  }

  const paid = payment?.status === "SUCCEEDED";

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <CreditCard size={16} className="text-muted-foreground" />
          Payment
          <ShieldCheck size={15} className="text-muted-foreground/50" aria-label="Verified server-side" />
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {waitingForServer && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Loader2 size={14} className="animate-spin" /> Loading payment state…
          </p>
        )}

        {!waitingForServer && paid && (
          <div className="flex flex-col gap-2">
            <Badge variant="success" className="w-fit gap-1">
              <CheckCircle2 size={13} /> {STATUS_LABEL.SUCCEEDED}
            </Badge>
            <p className="text-muted-foreground">
              {payment!.provider === "RAZORPAY"
                ? `Payment ID ${payment!.providerPaymentId ?? "—"} confirmed by the server.`
                : "This order is recorded as paid."}
            </p>
          </div>
        )}

        {!waitingForServer && !paid && payment && (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={statusVariant(payment.status)}>{STATUS_LABEL[payment.status]}</Badge>
            <span className="text-muted-foreground">Amount {payment.amount} {payment.currency}</span>
          </div>
        )}

        {!waitingForServer && !paid && payableOrder && (
          <Button onClick={() => { void handlePayNow(); }} disabled={busy} className="w-full sm:w-auto">
            {busy ? (
              <>
                <Loader2 size={15} className="animate-spin" /> Processing…
              </>
            ) : (
              <>
                <CreditCard size={15} /> Pay Now
              </>
            )}
          </Button>
        )}

        {!waitingForServer && !paid && !payableOrder && (
          <p className="text-muted-foreground">
            {orderStatus === "CANCELLED"
              ? "This order was cancelled — no payment will be taken."
              : "This order is no longer open for payment."}
          </p>
        )}

        {dismissed && !paid && (
          <p className="text-xs text-muted-foreground">
            The payment window was closed. Your order is still pending — you can try again whenever you are ready.
          </p>
        )}

        {uiError && (
          <div role="alert" className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {uiError}
          </div>
        )}

        <p className="text-xs text-muted-foreground">
          Payments are verified securely by Razorpay. Your order is confirmed only after the payment is verified.
        </p>
      </CardContent>
    </Card>
  );
}