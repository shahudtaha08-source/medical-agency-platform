"use client";

import { useMemo, useState } from "react";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { Plus, Search, PackageOpen, Trash2 } from "lucide-react";
import { DataTable } from "@/components/data-table/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { useDebounce } from "@/hooks/use-debounce";
import { useInventoryList } from "@/hooks/use-inventory";
import { StockMovementActions } from "@/components/inventory/stock-movement-actions";
import { MovementHistory } from "@/components/inventory/movement-history";
import { ShopCatalogStatusBadge } from "@/components/inventory/shop-catalog-status";
import { BatchCreateSheet } from "@/components/inventory/batch-create-sheet";
import { BatchDeleteSheet } from "@/components/inventory/batch-delete-sheet";
import type { InventoryBatch } from "@/types/inventory";

function expiryTone(dateStr: string): "destructive" | "warning" | "success" {
  const days = (new Date(dateStr).getTime() - Date.now()) / 86400000;
  if (days < 0) return "destructive";
  if (days <= 90) return "warning";
  return "success";
}

const columns: ColumnDef<InventoryBatch>[] = [
  { accessorKey: "medicine.name", header: "Medicine", cell: ({ row }) => row.original.medicine?.name ?? `#${row.original.medicineId}` },
  { accessorKey: "batchNumber", header: "Batch" },
  {
    accessorKey: "quantity",
    header: "Stock",
    cell: ({ row }) => {
      const low = row.original.quantity <= row.original.minimumStockThreshold;
      return <Badge variant={low ? "warning" : "success"}>{row.original.quantity} units</Badge>;
    },
  },
  {
    accessorKey: "expiryDate",
    header: "Expiry",
    cell: ({ row }) => (
      <Badge variant={expiryTone(row.original.expiryDate)}>
        {new Date(row.original.expiryDate).toLocaleDateString()}
      </Badge>
    ),
  },
  {
    id: "shopCatalog",
    header: "Shop Catalog",
    cell: ({ row }) => <ShopCatalogStatusBadge shopCatalog={row.original.shopCatalog} />,
  },
];

export default function AdminInventoryPage() {
  const [search, setSearch] = useState("");
  const debouncedBatchNumber = useDebounce(search, 350);
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 });
  const [selectedBatch, setSelectedBatch] = useState<InventoryBatch | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<InventoryBatch | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const { data, isLoading, isError } = useInventoryList(
    pagination.pageIndex + 1,
    pagination.pageSize,
    debouncedBatchNumber || undefined,
  );

  const columnsMemo = useMemo<ColumnDef<InventoryBatch>[]>(
    () => [
      ...columns,
      {
        id: "actions",
        header: "",
        cell: ({ row }) => (
          <div className="flex justify-end">
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-destructive hover:text-destructive"
              aria-label={`Delete batch ${row.original.batchNumber}`}
              onClick={(e) => {
                e.stopPropagation();
                setSuccessMessage(null);
                setDeleteTarget(row.original);
              }}
            >
              <Trash2 size={14} />
            </Button>
          </div>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold">Inventory</h1>
          <p className="text-sm text-muted-foreground mt-1">Full admin view — includes create and delete operations.</p>
        </div>
        <Button
          size="sm"
          className="gap-1.5"
          onClick={() => {
            setSuccessMessage(null);
            setCreateOpen(true);
          }}
        >
          <Plus size={14} /> Add batch
        </Button>
      </div>

      {successMessage && (
        <div className="rounded-md bg-emerald-50 dark:bg-emerald-950 border border-emerald-200 dark:border-emerald-800 px-4 py-2.5 text-sm text-emerald-700 dark:text-emerald-400 flex items-center justify-between">
          {successMessage}
          <button
            onClick={() => setSuccessMessage(null)}
            className="text-xs ml-4 hover:underline"
            aria-label="Dismiss"
          >
            Dismiss
          </button>
        </div>
      )}

      {isError ? (
        <div className="rounded-xl border border-dashed p-16 flex flex-col items-center justify-center text-center">
          <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center mb-4">
            <PackageOpen size={20} className="text-muted-foreground" />
          </div>
          <h3 className="font-semibold mb-1">Inventory API not connected</h3>
          <p className="text-sm text-muted-foreground max-w-sm">
            Start the backend server and refresh to load inventory data.
          </p>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 border rounded-lg px-3 py-2 max-w-sm bg-background">
            <Search size={14} className="text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPagination((p) => ({ ...p, pageIndex: 0 }));
              }}
              placeholder="Search by batch number…"
              className="outline-none text-sm w-full bg-transparent"
            />
          </div>

          <DataTable
            columns={columnsMemo}
            data={data?.data ?? []}
            isLoading={isLoading}
            manualPagination
            pageCount={data?.meta.totalPages ?? 0}
            pagination={pagination}
            onPaginationChange={setPagination}
            onRowClick={(batch) => setSelectedBatch(batch)}
          />
        </>
      )}

      <Sheet open={selectedBatch !== null} onOpenChange={(open) => !open && setSelectedBatch(null)}>
        <SheetContent>
          {selectedBatch && (
            <>
              <SheetHeader>
                <SheetTitle>{selectedBatch.medicine?.name ?? `Batch #${selectedBatch.id}`}</SheetTitle>
                <SheetDescription>Batch {selectedBatch.batchNumber}</SheetDescription>
              </SheetHeader>
              <div className="space-y-6">
                <div className="flex items-center justify-between text-sm border rounded-md px-3 py-2">
                  <span className="text-muted-foreground">Shop Catalog</span>
                  <ShopCatalogStatusBadge shopCatalog={selectedBatch.shopCatalog} />
                </div>
                <StockMovementActions inventoryBatchId={selectedBatch.id} currentQuantity={selectedBatch.quantity} />
                <MovementHistory inventoryBatchId={selectedBatch.id} />
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      <BatchCreateSheet
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(batchNumber) => {
          setSuccessMessage(`Inventory batch "${batchNumber}" created.`);
        }}
      />

      <BatchDeleteSheet
        batch={deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        onDeleted={(batchNumber) => {
          setDeleteTarget(null);
          setSuccessMessage(`Inventory batch "${batchNumber}" deleted.`);
        }}
      />
    </div>
  );
}
