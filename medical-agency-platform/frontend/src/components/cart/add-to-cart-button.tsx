"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Loader2, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useCartStore } from "@/store/cart-store";
import type { StockStatus } from "@/types/shop-catalog";

interface AddToCartButtonProps {
  /** Shop Catalog entry id (ShopMedicine) — the commercial identity the
   *  cart API expects. NEVER a Master Medicine id. */
  shopMedicineId: number;
  /** Availability as reported by GET /api/catalog. */
  stockStatus: StockStatus;
  name: string;
  variant?: "default" | "outline" | "secondary" | "ghost";
  size?: "default" | "sm" | "icon";
  className?: string;
  /** Show the customer-safe error inline near the button (drawer). */
  showInlineError?: boolean;
}

/**
 * Add-to-cart for the CUSTOMER catalog surface.
 *
 * - Sends ONLY { shopMedicineId, quantity: 1 } to POST /api/cart/items —
 *   never any price field (the backend rejects those outright).
 * - Disabled with a reason when the entry is out of stock; no purchase
 *   implication for unavailable products.
 * - No optimistic state: the button flips to "Added" only after the
 *   backend confirms, and the store adopts the returned cart verbatim.
 * - Single-flight: further clicks are ignored while an add is in flight.
 */
export function AddToCartButton({
  shopMedicineId,
  stockStatus,
  name,
  variant = "default",
  size = "sm",
  className,
  showInlineError = false,
}: AddToCartButtonProps) {
  const addItem = useCartStore((s) => s.addItem);
  const anyAddPending = useCartStore((s) => s.addingShopMedicineId !== null);
  const error = useCartStore((s) => s.error);
  const clearError = useCartStore((s) => s.clearError);

  const [justAdded, setJustAdded] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  if (stockStatus !== "IN_STOCK") {
    // Out-of-stock UX: no misleading affordance, clear reason.
    return (
      <Button variant="secondary" size={size} className={cn("gap-1.5", className)} disabled>
        <ShoppingCart size={14} /> Out of stock
      </Button>
    );
  }

  const handleAdd = async () => {
    if (anyAddPending) return; // prevent double submission
    const ok = await addItem({ shopMedicineId, quantity: 1 });
    if (ok) {
      setJustAdded(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setJustAdded(false), 2500);
    }
  };

  return (
    <span className={cn("inline-flex flex-col gap-1", className)}>
      <Button
        variant={justAdded ? "outline" : variant}
        size={size}
        className="gap-1.5"
        disabled={anyAddPending}
        aria-label={`Add ${name} to cart`}
        onClick={handleAdd}
      >
        {justAdded ? (
          <>
            <Check size={14} className="text-emerald-600 dark:text-emerald-400" /> Added
          </>
        ) : anyAddPending ? (
          <>
            <Loader2 size={14} className="animate-spin" /> Adding…
          </>
        ) : (
          <>
            <ShoppingCart size={14} /> Add to cart
          </>
        )}
      </Button>
      {showInlineError && error && (
        <button
          type="button"
          onClick={clearError}
          className="text-left text-xs text-destructive hover:underline"
        >
          {error} <span className="text-muted-foreground">(tap to dismiss)</span>
        </button>
      )}
    </span>
  );
}
