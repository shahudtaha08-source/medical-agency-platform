"use client";

import { ColumnDef } from "@tanstack/react-table";
import { Eye } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AddToCartButton } from "@/components/cart/add-to-cart-button";
import type { CustomerCatalogItem } from "@/types/shop-catalog";

const fmtINR = (value: string) =>
  "₹" + Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Customer catalog columns — renders ONLY fields from GET /api/catalog.
 * There is deliberately no MRP column: the customer price is the shop's
 * finalPrice; Master catalog pricing never reaches this component.
 */
export function getCustomerCatalogColumns(
  onView: (item: CustomerCatalogItem) => void,
): ColumnDef<CustomerCatalogItem>[] {
  return [
    {
      accessorKey: "name",
      header: "Name",
      cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
    },
    {
      accessorKey: "manufacturer",
      header: "Manufacturer",
      cell: ({ row }) => row.original.manufacturer,
    },
    {
      accessorKey: "packSize",
      header: "Pack size",
      cell: ({ row }) => row.original.packSize,
    },
    {
      id: "price",
      header: "Price",
      cell: ({ row }) => {
        const { finalPrice, discountPercent } = row.original;
        return (
          <div className="flex flex-col">
            <span className="font-semibold">{fmtINR(finalPrice)}</span>
            {discountPercent && Number(discountPercent) > 0 && (
              <span className="text-xs text-emerald-600 dark:text-emerald-400">
                {Number(discountPercent).toFixed(0)}% off ₹{Number(row.original.sellingPrice).toFixed(2)}
              </span>
            )}
          </div>
        );
      },
    },
    {
      accessorKey: "stockStatus",
      header: "Availability",
      cell: ({ row }) =>
        row.original.stockStatus === "IN_STOCK" ? (
          <Badge variant="success">
            In stock · {row.original.availableQuantity.toLocaleString("en-IN")}
          </Badge>
        ) : (
          <Badge variant="secondary">Out of stock</Badge>
        ),
    },
    {
      id: "actions",
      header: "",
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          {/* Add-to-cart keys on the SHOP entry id from /api/catalog —
              never a Master Medicine id. Disabled with a reason when the
              item is out of stock. */}
          <AddToCartButton
            shopMedicineId={row.original.id}
            stockStatus={row.original.stockStatus}
            name={row.original.name}
            variant="outline"
          />
          <Button
            variant="ghost"
            size="sm"
            className="gap-1"
            onClick={(e) => {
              e.stopPropagation();
              onView(row.original);
            }}
          >
            <Eye size={14} /> View
          </Button>
        </div>
      ),
    },
  ];
}
