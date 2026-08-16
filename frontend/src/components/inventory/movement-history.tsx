"use client";

import { useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/data-table/data-table";
import { useMovements } from "@/hooks/use-stock-movements";
import type { StockMovement, StockMovementType } from "@/types/stock-movement";

const TYPE_BADGE: Record<StockMovementType, { label: string; variant: "success" | "warning" | "secondary" }> = {
  IN: { label: "Stock In", variant: "success" },
  OUT: { label: "Stock Out", variant: "warning" },
  ADJUSTMENT: { label: "Adjustment", variant: "secondary" },
};

const columns: ColumnDef<StockMovement>[] = [
  {
    accessorKey: "createdAt",
    header: "Date",
    cell: ({ row }) => new Date(row.original.createdAt).toLocaleString(),
  },
  {
    accessorKey: "movementType",
    header: "Type",
    cell: ({ row }) => {
      const badge = TYPE_BADGE[row.original.movementType];
      return <Badge variant={badge.variant}>{badge.label}</Badge>;
    },
  },
  {
    accessorKey: "quantity",
    header: "Quantity",
    cell: ({ row }) => {
      const { movementType, quantity, quantityAfter, quantityBefore } = row.original;
      const signed = movementType === "OUT" ? -quantity : movementType === "ADJUSTMENT" ? quantityAfter - quantityBefore : quantity;
      return <span className={signed < 0 ? "text-destructive" : "text-emerald-600"}>{signed > 0 ? `+${signed}` : signed}</span>;
    },
  },
  {
    id: "beforeAfter",
    header: "Before → After",
    cell: ({ row }) => `${row.original.quantityBefore} → ${row.original.quantityAfter}`,
  },
  {
    accessorKey: "reason",
    header: "Reason",
    cell: ({ row }) => row.original.reason ?? "—",
  },
  {
    id: "reference",
    header: "Reference",
    cell: ({ row }) =>
      row.original.referenceType
        ? `${row.original.referenceType}${row.original.referenceId ? ` #${row.original.referenceId}` : ""}`
        : "—",
  },
];

interface MovementHistoryProps {
  inventoryBatchId: number;
}

/**
 * INTEGRATION POINT: drop this into your Chunk 1 inventory detail panel,
 * below or alongside StockMovementActions, passing the same batch id.
 */
export function MovementHistory({ inventoryBatchId }: MovementHistoryProps) {
  const [page, setPage] = useState(0);
  const { data, isLoading, isError } = useMovements(inventoryBatchId, page + 1, 10);

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold">Movement history</h3>
      {isError ? (
        <p className="text-sm text-destructive">Couldn't load movement history.</p>
      ) : (
        <DataTable
          columns={columns}
          data={data?.data ?? []}
          isLoading={isLoading}
          manualPagination
          pageCount={data?.meta.totalPages ?? 0}
          pagination={{ pageIndex: page, pageSize: 10 }}
          onPaginationChange={(updater) => {
            const next = typeof updater === "function" ? updater({ pageIndex: page, pageSize: 10 }) : updater;
            setPage(next.pageIndex);
          }}
        />
      )}
    </div>
  );
}
