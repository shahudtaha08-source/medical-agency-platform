"use client";

import { useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { History } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/data-table/data-table";
import { useMovements } from "@/hooks/use-stock-movements";
import type { MovementType, StockMovement } from "@/types/stock-movement";

/** Badge config keyed by the actual schema MovementType enum values */
const TYPE_BADGE: Record<
  MovementType,
  { label: string; variant: "success" | "warning" | "secondary" }
> = {
  INWARD:     { label: "Stock In",   variant: "success" },
  OUTWARD:    { label: "Stock Out",  variant: "warning" },
  ADJUSTMENT: { label: "Adjustment", variant: "secondary" },
};

const columns: ColumnDef<StockMovement>[] = [
  {
    accessorKey: "createdAt",
    header: "Date / Time",
    cell: ({ row }) =>
      new Date(row.original.createdAt).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
  },
  {
    accessorKey: "type",
    header: "Type",
    cell: ({ row }) => {
      const cfg = TYPE_BADGE[row.original.type];
      return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
    },
  },
  {
    accessorKey: "delta",
    header: "Delta",
    cell: ({ row }) => {
      const d = row.original.delta;
      return (
        <span className={d < 0 ? "text-destructive font-medium" : "text-emerald-600 font-medium"}>
          {d > 0 ? `+${d}` : d}
        </span>
      );
    },
  },
  {
    id: "beforeAfter",
    header: "Before → After",
    cell: ({ row }) => (
      <span className="font-mono text-xs">
        {row.original.quantityBefore} → {row.original.quantityAfter}
      </span>
    ),
  },
  {
    accessorKey: "notes",
    header: "Notes",
    cell: ({ row }) => (
      <span className="text-muted-foreground text-xs">
        {row.original.notes ?? "—"}
      </span>
    ),
  },
  {
    accessorKey: "referenceNumber",
    header: "Reference",
    cell: ({ row }) => (
      <span className="text-xs font-mono">
        {row.original.referenceNumber ?? "—"}
      </span>
    ),
  },
  {
    accessorKey: "performedBy",
    header: "Performed by",
    cell: ({ row }) => (
      <span className="text-xs text-muted-foreground">
        {row.original.performedBy ?? "—"}
      </span>
    ),
  },
];

interface MovementHistoryProps {
  inventoryBatchId: number;
}

/**
 * Movement history panel for an inventory batch.
 * Shows a paginated, newest-first list of all stock movements.
 * Includes: loading state, empty state, error state, pagination.
 *
 * Uses actual schema field names: type, delta, notes, referenceNumber, performedBy.
 */
export function MovementHistory({ inventoryBatchId }: MovementHistoryProps) {
  const [page, setPage] = useState(0);
  const { data, isLoading, isError } = useMovements(inventoryBatchId, page + 1, 10);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <History size={14} className="text-muted-foreground" />
        <h3 className="text-sm font-semibold">Movement history</h3>
        {data && (
          <span className="text-xs text-muted-foreground ml-auto">
            {data.meta.total} record{data.meta.total !== 1 ? "s" : ""}
          </span>
        )}
      </div>

      {/* Error state */}
      {isError && (
        <div className="rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2 text-xs text-destructive">
          Couldn&apos;t load movement history. Check that the backend is running.
        </div>
      )}

      {/* Loading skeleton */}
      {isLoading && (
        <div className="space-y-2">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="h-8 bg-muted rounded animate-pulse" />
          ))}
        </div>
      )}

      {/* Empty state */}
      {!isLoading && !isError && data?.data.length === 0 && (
        <div className="rounded-lg border border-dashed py-8 flex flex-col items-center gap-2 text-center">
          <History size={20} className="text-muted-foreground" />
          <p className="text-sm text-muted-foreground">No movements recorded yet.</p>
          <p className="text-xs text-muted-foreground">
            Use Stock In, Stock Out, or Adjust above to create the first record.
          </p>
        </div>
      )}

      {/* Data table */}
      {!isLoading && !isError && data && data.data.length > 0 && (
        <DataTable
          columns={columns}
          data={data.data}
          isLoading={false}
          manualPagination
          pageCount={data.meta.totalPages}
          pagination={{ pageIndex: page, pageSize: 10 }}
          onPaginationChange={(updater) => {
            const next =
              typeof updater === "function"
                ? updater({ pageIndex: page, pageSize: 10 })
                : updater;
            setPage(next.pageIndex);
          }}
        />
      )}
    </div>
  );
}
