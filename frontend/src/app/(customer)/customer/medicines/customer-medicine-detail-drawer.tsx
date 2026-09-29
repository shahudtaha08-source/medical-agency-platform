"use client";

import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { AddToCartButton } from "@/components/cart/add-to-cart-button";
import type { CustomerCatalogItem } from "@/types/shop-catalog";

const fmtINR = (value: string) =>
  "₹" + Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

interface CustomerMedicineDetailDrawerProps {
  /** The catalog row the user clicked — rendered directly, no extra API calls. */
  item: CustomerCatalogItem | null;
  onOpenChange: (open: boolean) => void;
}

/**
 * Customer-safe medicine detail drawer.
 *
 * Renders from the clicked catalog row itself — it makes NO additional API
 * calls, so it can never pull Master Catalog data (MRP, composition flags,
 * discontinued status) or inventory internals that /api/catalog does not
 * return. Alternatives/variants sections are intentionally absent (later
 * phase).
 */
export function CustomerMedicineDetailDrawer({
  item,
  onOpenChange,
}: CustomerMedicineDetailDrawerProps) {
  return (
    <Sheet open={item !== null} onOpenChange={onOpenChange}>
      <SheetContent>
        {item ? (
          <>
            <SheetHeader>
              <SheetTitle>{item.name}</SheetTitle>
              <SheetDescription>
                {item.manufacturer} · {item.packSize}
              </SheetDescription>
            </SheetHeader>

            <div className="flex gap-2 mb-6">
              {item.stockStatus === "IN_STOCK" ? (
                <Badge variant="success">
                  In stock · {item.availableQuantity.toLocaleString("en-IN")}
                </Badge>
              ) : (
                /* Out-of-stock UX: clear status, no purchase implication —
                   the item stays browsable. */
                <Badge variant="secondary">Out of stock</Badge>
              )}
              {item.discountPercent && Number(item.discountPercent) > 0 && (
                <Badge variant="success">{Number(item.discountPercent).toFixed(0)}% off</Badge>
              )}
            </div>

            {/* Price block — the shop's customer price only. There is no MRP
                field anywhere in this component, by design. */}
            <div className="grid grid-cols-2 gap-4 mb-6">
              <div>
                <div className="text-xs text-muted-foreground">Price</div>
                <div className="text-lg font-semibold">{fmtINR(item.finalPrice)}</div>
                {item.discountPercent && Number(item.discountPercent) > 0 && (
                  <div className="text-xs text-muted-foreground">
                    {Number(item.discountPercent).toFixed(0)}% off ₹{Number(item.sellingPrice).toFixed(2)}
                  </div>
                )}
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Availability</div>
                {/* Live sellable figure from GET /api/catalog — the same
                    summed InventoryBatch.quantity the sale path honours. */}
                <div className="text-lg font-semibold">
                  {item.stockStatus === "IN_STOCK"
                    ? `${item.availableQuantity.toLocaleString("en-IN")} in stock`
                    : "Out of stock"}
                </div>
              </div>
            </div>

            <div className="space-y-3 text-sm">
              <div className="flex justify-between border-b pb-2">
                <span className="text-muted-foreground">Manufacturer</span>
                <span className="font-medium">{item.manufacturer}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Pack size</span>
                <span className="font-medium">{item.packSize}</span>
              </div>
            </div>

            {/* Add to cart — same shared button as the catalog row: sends
                only the shop entry id + quantity 1; disabled with a clear
                reason when out of stock. Errors surface inline, safely. */}
            <div className="mt-6">
              <AddToCartButton
                shopMedicineId={item.id}
                stockStatus={item.stockStatus}
                name={item.name}
                size="default"
                showInlineError
              />
            </div>

            {/* Internal ids (shop entry id, master medicine id) are
                deliberately not shown — customers don't need them. */}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Loading…</p>
        )}
      </SheetContent>
    </Sheet>
  );
}
