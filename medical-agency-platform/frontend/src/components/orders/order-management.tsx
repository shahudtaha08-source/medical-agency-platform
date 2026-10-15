"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { AlertTriangle, ShoppingCart } from "lucide-react";
import { DataTable } from "@/components/data-table/data-table";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { useOrders } from "@/hooks/use-orders";
import { orderError } from "@/services/orders.service";
import type { StaffOrder } from "@/types/order";
import { fmtDate, fmtINR, fmtStatus, orderStatusVariant } from "./order-format";

export function OrderManagement({ basePath }: { basePath: string }) {
  const router = useRouter();
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 });

  const { data, isLoading, isError, error } = useOrders(pagination.pageIndex + 1, pagination.pageSize);
  const orders = data?.data ?? [];

  const columns = useMemo<ColumnDef<StaffOrder>[]>(
    () => [
      {
        accessorKey: "orderId",
        header: "Order",
        cell: ({ row }) => <span className="font-medium">#{row.original.orderId}</span>,
      },
      {
        id: "customer",
        header: "Customer",
        cell: ({ row }) => (
          <div className="min-w-0 max-w-64">
            <p className="font-medium truncate">{row.original.customer.fullName || `Customer ${row.original.customer.id}`}</p>
            <p className="text-xs text-muted-foreground truncate">{row.original.customer.email}</p>
            {row.original.customer.phone && (
              <p className="text-xs text-muted-foreground truncate">{row.original.customer.phone}</p>
            )}
          </div>
        ),
      },
      {
        accessorKey: "createdAt",
        header: "Placed",
        cell: ({ row }) => fmtDate(row.original.createdAt),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => <Badge variant={orderStatusVariant(row.original.status)}>{fmtStatus(row.original.status)}</Badge>,
      },
      {
        id: "items",
        header: "Items",
        cell: ({ row }) => row.original.items.length,
      },
      {
        accessorKey: "subtotal",
        header: "Subtotal",
        cell: ({ row }) => <span className="font-medium">{fmtINR(row.original.subtotal)}</span>,
      },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold">Orders</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          All customer orders, read-only. Select an order to inspect its details and historical snapshots.
        </p>
      </div>

      {isError && (
        <Card className="border-destructive/30">
          <CardContent className="flex flex-col items-center gap-2 py-8 text-center">
            <AlertTriangle size={24} className="text-muted-foreground" />
            <p className="text-sm font-medium">Could not load orders</p>
            <p className="max-w-sm text-xs text-muted-foreground">
              {orderError(error)} Make sure the backend is running and you are logged in as STAFF or ADMIN.
            </p>
          </CardContent>
        </Card>
      )}

      {!isError && !isLoading && orders.length === 0 && (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <ShoppingCart size={28} className="text-muted-foreground" />
            <p className="text-sm font-medium">No orders yet</p>
            <p className="text-xs text-muted-foreground">
              Customer orders will appear here once customers place them.
            </p>
          </CardContent>
        </Card>
      )}

      {!isError && orders.length > 0 && (
        <DataTable
          columns={columns}
          data={orders}
          isLoading={isLoading}
          manualPagination
          pageCount={data?.meta.totalPages ?? 0}
          pagination={pagination}
          onPaginationChange={setPagination}
          onRowClick={(order) => router.push(`${basePath}/${order.orderId}`)}
        />
      )}

      {isLoading && !data && (
        <div className="space-y-2">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="h-10 rounded bg-muted animate-pulse" />
          ))}
        </div>
      )}
    </div>
  );
}