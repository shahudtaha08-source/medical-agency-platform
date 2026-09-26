"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Loader2, ShoppingCart } from "lucide-react";
import { useCartStore } from "@/store/cart-store";
import type { StockStatus } from "@/types/shop-catalog";

interface StorefrontAddToCartProps {
  /** Shop Catalog entry id — the same id GET /api/catalog returns in `id`. */
  shopMedicineId: number;
  stockStatus: StockStatus;
  name: string;
}

/**
 * Storefront-styled add-to-cart.
 *
 * Reuses the EXISTING cart store / POST /api/cart/items contract (the same
 * one `AddToCartButton` uses in the customer portal): only `shopMedicineId`
 * and `quantity` are sent, never a price, and the server cart is adopted
 * verbatim on success. Single-flight while an add is in flight, and disabled
 * with a clear reason when the entry is out of stock.
 *
 * The button is only rendered for signed-in CUSTOMERs — /api/cart is
 * CUSTOMER-only, and this public page must not offer an action that would
 * be rejected.
 */
export function StorefrontAddToCart({
  shopMedicineId,
  stockStatus,
  name,
}: StorefrontAddToCartProps) {
  const addItem = useCartStore((s) => s.addItem);
  const anyAddPending = useCartStore((s) => s.addingShopMedicineId !== null);
  const error = useCartStore((s) => s.error);
  const clearError = useCartStore((s) => s.clearError);

  const [justAdded, setJustAdded] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  if (stockStatus !== "IN_STOCK") {
    return (
      <button type="button" className="smr-add" disabled>
        <ShoppingCart />
        Out of stock
      </button>
    );
  }

  const handleAdd = async () => {
    if (anyAddPending) return;
    const ok = await addItem({ shopMedicineId, quantity: 1 });
    if (!ok) return;
    setJustAdded(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setJustAdded(false), 2500);
  };

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={handleAdd}
        disabled={anyAddPending}
        aria-label={`Add ${name} to cart`}
        className={`smr-add${justAdded ? " is-added" : ""}`}
      >
        {justAdded ? (
          <>
            <Check />
            Added
          </>
        ) : anyAddPending ? (
          <>
            <Loader2 className="animate-spin" />
            Adding…
          </>
        ) : (
          <>
            <ShoppingCart />
            Add to cart
          </>
        )}
      </button>
      {error && (
        <button
          type="button"
          onClick={clearError}
          className="text-left text-[11px] text-red-600 hover:underline"
        >
          {error}{" "}
          <span className="text-muted-foreground">(tap to dismiss)</span>
        </button>
      )}
    </span>
  );
}
