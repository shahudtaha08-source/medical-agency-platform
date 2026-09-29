"use client";

import { Pill, SearchX, TriangleAlert } from "lucide-react";
import { StorefrontAddToCart } from "@/components/storefront/storefront-add-to-cart";
import type { CustomerCatalogItem } from "@/types/shop-catalog";

/** Rupee formatting for shop prices — same convention as the customer table. */
const fmtINR = (value: string) =>
  "₹" +
  Number(value).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

/**
 * One catalogue card. Renders ONLY fields present on the customer-safe
 * projection returned by GET /api/catalog — name, manufacturer, pack size,
 * finalPrice, discountPercent, availableQuantity and stockStatus. Master MRP,
 * purchase prices and batch internals are not on this type and cannot leak.
 *
 * `canOrder` is true only for a signed-in CUSTOMER, because /api/cart is
 * CUSTOMER-only and this is a public page.
 */
export function MedicineCard({
  item,
  canOrder,
}: {
  item: CustomerCatalogItem;
  canOrder: boolean;
}) {
  const inStock = item.stockStatus === "IN_STOCK";
  const hasDiscount =
    item.discountPercent !== null && Number(item.discountPercent) > 0;

  return (
    <article className="smr-medicine-card">
      <div className="smr-medicine-top">
        <span className="smr-pill-tag">
          <Pill size={11} strokeWidth={2.2} />
          {item.packSize || "Medicine"}
        </span>
        <span
          className={`smr-stock ${inStock ? "smr-stock-in" : "smr-stock-out"}`}
        >
          {inStock
            ? `${item.availableQuantity.toLocaleString("en-IN")} in stock`
            : "Out of stock"}
        </span>
      </div>

      <h3 className="smr-medicine-name">{item.name}</h3>
      <p className="smr-medicine-maker">{item.manufacturer}</p>

      <div className="smr-medicine-foot">
        <div>
          <span className="smr-price">{fmtINR(item.finalPrice)}</span>
          {hasDiscount && (
            <>
              <span className="smr-price-was">{fmtINR(item.sellingPrice)}</span>
              <span className="smr-off">
                {Number(item.discountPercent).toFixed(0)}% off
              </span>
            </>
          )}
        </div>

        {canOrder ? (
          <StorefrontAddToCart
            shopMedicineId={item.id}
            stockStatus={item.stockStatus}
            name={item.name}
          />
        ) : (
          <span className="smr-pack">{item.packSize}</span>
        )}
      </div>
    </article>
  );
}

/** Empty / error / sign-in gate panels — customer-safe copy, never raw API text. */
export function ShopState({
  variant,
  title,
  body,
  action,
}: {
  variant: "empty" | "error" | "gate";
  title: string;
  body: string;
  action?: React.ReactNode;
}) {
  const Icon =
    variant === "empty" ? SearchX : variant === "error" ? TriangleAlert : Pill;
  return (
    <div className="smr-state">
      <div className="smr-state-icon">
        <Icon size={22} />
      </div>
      <h2>{title}</h2>
      <p>{body}</p>
      {action}
    </div>
  );
}

/** Loading placeholder grid — same card footprint, no content. */
export function ShopSkeletonGrid({ count }: { count: number }) {
  return (
    <div className="smr-skeleton-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="smr-skeleton" />
      ))}
    </div>
  );
}
