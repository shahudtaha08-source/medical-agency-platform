"use client";

import { useEffect } from "react";
import Link from "next/link";
import { ShoppingCart } from "lucide-react";
import { useCartStore } from "@/store/cart-store";

/**
 * Cart access + item-count badge for the customer area.
 *
 * The count comes ONLY from the backend cart (GET /api/cart via the cart
 * store) — there is no second/local cart count that could drift. Fetches
 * once on mount so the badge is correct on any customer page; refetches
 * happen through the store's mutations (add/update/remove adopt the server
 * response), so no polling is needed.
 *
 * Renders as a small icon-link suitable for the customer header (works on
 * mobile where the sidebar is hidden), and reuses the same count next to
 * the sidebar's Cart entry.
 */
export function CartNavButton() {
  const itemsCount = useCartStore((s) => s.cart?.itemsCount ?? null);
  const fetchCart = useCartStore((s) => s.fetchCart);

  // Backend is the source of truth — fetch on first mount of the customer
  // area (idempotent: the endpoint lazily creates/returns the user's cart).
  useEffect(() => {
    void fetchCart();
  }, [fetchCart]);

  return (
    <Link
      href="/customer/cart"
      className="relative inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
      aria-label={`Cart${itemsCount ? `, ${itemsCount} items` : ""}`}
    >
      <ShoppingCart size={17} />
      {itemsCount !== null && itemsCount > 0 && (
        <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-semibold flex items-center justify-center">
          {itemsCount > 99 ? "99+" : itemsCount}
        </span>
      )}
    </Link>
  );
}

/** Count badge for inline use next to a nav label (sidebar). */
export function CartNavCount() {
  const itemsCount = useCartStore((s) => s.cart?.itemsCount ?? 0);
  if (itemsCount <= 0) return null;
  return (
    <span className="ml-auto inline-flex min-w-[18px] h-[18px] px-1 rounded-full bg-primary/10 text-primary text-[10px] font-semibold items-center justify-center">
      {itemsCount > 99 ? "99+" : itemsCount}
    </span>
  );
}
