"use client";

import { Store } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { BatchShopCatalogInfo } from "@/types/inventory";

/**
 * Shared Shop Catalog status indicator for inventory rows.
 * Used by both the staff and admin inventory pages so the two portals
 * render the same status semantics:
 *
 *   ACTIVE    → green badge + shop final price (customer-facing price)
 *   INACTIVE  → gray badge + shop final price (entry exists but hidden)
 *   Not Added → dashed muted badge; the medicine has no ShopMedicine row.
 *
 * PRICE BOUNDARY: the price shown here is ShopMedicine finalPrice — the
 * customer catalog price. It is labeled explicitly so it can never be
 * confused with InventoryBatch.sellingPrice (batch economics) or Master MRP.
 */
export function ShopCatalogStatusBadge({ shopCatalog }: { shopCatalog: BatchShopCatalogInfo | null | undefined }) {
  if (!shopCatalog) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-dashed px-2.5 py-0.5 text-xs text-muted-foreground">
        <Store size={11} /> Not added
      </span>
    );
  }

  const fmt = (value: string) =>
    "₹" + Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <span className="inline-flex items-center gap-1.5 flex-wrap">
      {shopCatalog.status === "ACTIVE" ? (
        <Badge variant="success">Active</Badge>
      ) : (
        <Badge variant="secondary">Inactive</Badge>
      )}
      <span className="text-xs text-muted-foreground">
        Shop price {fmt(shopCatalog.finalPrice)}
      </span>
    </span>
  );
}
