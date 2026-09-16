"use client";

import { useEffect } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Minus,
  Plus,
  RefreshCw,
  ShoppingCart,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useCartStore } from "@/store/cart-store";
import type { CartItem, CartItemState } from "@/types/cart";

// Money is DISPLAY-ONLY formatting of backend-provided decimal strings.
// No pricing math happens in this file — the backend subtotal/lineTotal are
// rendered exactly as received.
const fmtINR = (value: string) =>
  "₹" + Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Customer-safe copy + affordance set for each backend availability state. */
function availabilityUi(state: CartItemState): {
  label: string;
  variant: "success" | "secondary" | "destructive";
  hint?: string;
  canChangeQuantity: boolean;
} {
  switch (state) {
    case "ACTIVE":
      return { label: "Available", variant: "success", canChangeQuantity: true };
    case "INACTIVE":
      return {
        label: "No longer available",
        variant: "secondary",
        hint: "This medicine is currently unavailable in the shop catalog. It stays here so you don't lose track of it — remove it if you no longer need it.",
        canChangeQuantity: false,
      };
    case "OUT_OF_STOCK":
      return {
        label: "Out of stock",
        variant: "secondary",
        hint: "This medicine is out of stock right now. Keep it here and check back later, or remove it.",
        canChangeQuantity: false,
      };
    case "INSUFFICIENT_STOCK":
      return {
        label: "More than available",
        variant: "destructive",
        hint: "Your requested quantity is more than the stock we currently have. Please reduce the quantity to continue.",
        canChangeQuantity: true, // reduction is exactly the remedy
      };
  }
}

function AvailabilityBadge({ state }: { state: CartItemState }) {
  const ui = availabilityUi(state);
  return <Badge variant={ui.variant}>{ui.label}</Badge>;
}

/** One cart row: identity, price block, quantity controls, remove. */
function CartItemRow({ item }: { item: CartItem }) {
  const updateItem = useCartStore((s) => s.updateItem);
  const removeItem = useCartStore((s) => s.removeItem);
  // Only THIS item's controls disable while its own request is pending.
  const isBusy = useCartStore((s) => s.mutatingItemIds.includes(item.cartItemId));
  const ui = availabilityUi(item.availabilityState);

  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-4 py-4 border-b last:border-b-0">
      {/* Product info */}
      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{item.name}</span>
          <AvailabilityBadge state={item.availabilityState} />
        </div>
        <div className="text-sm text-muted-foreground mt-0.5">
          {item.manufacturer} · {item.packSize}
        </div>
        {ui.hint && (
          <p className="text-xs text-muted-foreground mt-1 max-w-md">{ui.hint}</p>
        )}
      </div>

      {/* Price block — backend values only */}
      <div className="sm:text-right shrink-0">
        <div className="font-semibold">{fmtINR(item.lineTotal)}</div>
        <div className="text-xs text-muted-foreground">
          {fmtINR(item.finalPrice)} each
          {item.discountPercent && Number(item.discountPercent) > 0 && (
            <> · {Number(item.discountPercent).toFixed(0)}% off</>
          )}
        </div>
      </div>

      {/* Quantity controls: [-] qty [+] — min 1, PATCH only; remove uses DELETE.
          INSUFFICIENT_STOCK items keep controls enabled so the customer can
          reduce; INACTIVE/OUT_OF_STOCK freeze them. Backend is the final
          authority — the confirmed quantity only changes after its response. */}
      <div className="flex items-center gap-1 shrink-0">
        <Button
          variant="outline"
          size="icon"
          className="h-8 w-8"
          disabled={!ui.canChangeQuantity || isBusy || item.quantity <= 1}
          aria-label={`Decrease quantity of ${item.name}`}
          onClick={() => updateItem(item.cartItemId, item.quantity - 1)}
        >
          <Minus size={14} />
        </Button>
        <span className="w-10 text-center text-sm font-medium select-none" aria-live="polite">
          {item.quantity}
        </span>
        <Button
          variant="outline"
          size="icon"
          className="h-8 w-8"
          disabled={!ui.canChangeQuantity || isBusy}
          aria-label={`Increase quantity of ${item.name}`}
          onClick={() => updateItem(item.cartItemId, item.quantity + 1)}
        >
          <Plus size={14} />
        </Button>
      </div>

      {/* Remove — always accessible regardless of availability state */}
      <div className="shrink-0">
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 text-muted-foreground hover:text-destructive"
          disabled={isBusy}
          aria-label={`Remove ${item.name} from cart`}
          onClick={() => removeItem(item.cartItemId)}
        >
          <Trash2 size={15} />
        </Button>
      </div>
    </div>
  );
}

/** Skeleton row for the initial load — stable layout, no jumps. */
function CartRowSkeleton() {
  return (
    <div className="flex items-center gap-4 py-4 border-b last:border-b-0 animate-pulse">
      <div className="flex-1 space-y-2">
        <div className="h-4 w-1/3 rounded bg-muted" />
        <div className="h-3 w-1/4 rounded bg-muted" />
      </div>
      <div className="h-4 w-20 rounded bg-muted" />
      <div className="h-8 w-28 rounded bg-muted" />
      <div className="h-8 w-8 rounded bg-muted" />
    </div>
  );
}

export default function CustomerCartPage() {
  const cart = useCartStore((s) => s.cart);
  const loading = useCartStore((s) => s.loading);
  const mutating = useCartStore((s) => s.mutating);
  const error = useCartStore((s) => s.error);
  const fetchCart = useCartStore((s) => s.fetchCart);
  const clearError = useCartStore((s) => s.clearError);

  // Single fetch on mount; persistence comes from the backend (cart is
  // keyed to the JWT user), so a reload refetches the same cart.
  useEffect(() => {
    void fetchCart();
  }, [fetchCart]);

  const items = cart?.items ?? [];
  const subtotal = cart?.subtotal ?? null;
  const hasInvalidItems = items.some(
    (i) => i.availabilityState === "INACTIVE" || i.availabilityState === "OUT_OF_STOCK",
  );

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl font-semibold">My Cart</h1>
        <p className="text-sm text-muted-foreground mt-1">
          {cart ? `${cart.itemsCount} item${cart.itemsCount === 1 ? "" : "s"} in your cart` : "Loading your cart…"}
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle size={16} className="text-destructive mt-0.5 shrink-0" />
            <p className="text-sm text-destructive">{error}</p>
          </div>
          <Button variant="ghost" size="sm" className="h-7 shrink-0" onClick={clearError}>
            Dismiss
          </Button>
        </div>
      )}

      {loading ? (
        /* Initial load — skeleton keeps the layout stable */
        <div className="rounded-xl border bg-card px-4">
          <CartRowSkeleton />
          <CartRowSkeleton />
          <CartRowSkeleton />
        </div>
      ) : items.length === 0 ? (
        /* Empty cart — friendly, with a clear path back to the catalog */
        <div className="rounded-xl border border-dashed p-16 flex flex-col items-center justify-center text-center">
          <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center mb-4">
            <ShoppingCart size={20} className="text-muted-foreground" />
          </div>
          <h3 className="font-semibold mb-1">Your cart is empty</h3>
          <p className="text-sm text-muted-foreground max-w-sm mb-4">
            Browse the shop catalog and add the medicines you need.
          </p>
          <Button asChild variant="outline" size="sm">
            <Link href="/customer/medicines">
              <ArrowLeft size={14} /> Browse medicines
            </Link>
          </Button>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_280px] items-start">
          {/* Items card */}
          <div className="rounded-xl border bg-card px-4">
            {items.map((item) => (
              <CartItemRow key={item.cartItemId} item={item} />
            ))}
          </div>

          {/* Summary card — subtotal rendered exactly as the backend sent it */}
          <div className="rounded-xl border bg-card p-4 space-y-3 lg:sticky lg:top-6">
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Subtotal ({cart!.itemsCount} items)</span>
              <span className="font-semibold">{fmtINR(subtotal!)}</span>
            </div>
            {hasInvalidItems && (
              <p className="text-xs text-muted-foreground">
                Items marked unavailable can&apos;t move to the next step — remove them or check back later.
              </p>
            )}
            {/* Checkout is intentionally NOT built yet (later phase) — the
                button is shown as disabled so the flow's shape is visible
                without pretending the capability exists. */}
            <Button className="w-full" disabled>
              Proceed to checkout
            </Button>
            <p className="text-[11px] text-muted-foreground text-center">
              Checkout will be available soon.
            </p>
          </div>
        </div>
      )}

      {/* Subtle background-refetch indicator for non-initial mutations */}
      {mutating && !loading && (
        <div className="fixed bottom-4 right-4 flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-xs text-muted-foreground shadow-sm">
          <RefreshCw size={12} className="animate-spin" />
          Updating cart…
        </div>
      )}
    </div>
  );
}
