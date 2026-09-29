"use client";

import { useMemo, useState } from "react";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { FileSearch, Search } from "lucide-react";
import { DataTable } from "@/components/data-table/data-table";
import { Badge } from "@/components/ui/badge";
import { useDebounce } from "@/hooks/use-debounce";
import { useTraceabilityBatches } from "@/hooks/use-traceability";
import { TraceabilityDetailSheet } from "@/components/traceability/traceability-detail-sheet";
import {
  STOCK_STATUS_META,
  expiryTone,
  fmtDate,
} from "@/components/traceability/traceability-format";
import type {
  TraceabilityBatch,
  TraceabilityQueryParams,
  TraceabilityStockStatus,
} from "@/types/traceability";

const STATUS_OPTIONS: Array<{ value: "" | TraceabilityStockStatus; label: string }> = [
  { value: "", label: "All statuses" },
  { value: "IN_STOCK", label: "In stock" },
  { value: "LOW_STOCK", label: "Low stock" },
  { value: "SOLD_OUT", label: "Sold out" },
  { value: "EXPIRING_SOON", label: "Expiring soon" },
  { value: "EXPIRED", label: "Expired" },
];

const columns: ColumnDef<TraceabilityBatch>[] = [
  {
    id: "medicine",
    header: "Medicine",
    cell: ({ row }) => (
      <div>
        <div className="font-medium">{row.original.medicine.name}</div>
        <div className="text-xs text-muted-foreground">
          {row.original.medicine.company ?? "—"} · {row.original.medicine.packSize}
        </div>
      </div>
    ),
  },
  {
    accessorKey: "batchNumber",
    header: "Batch",
    cell: ({ row }) => <span className="font-mono text-xs">{row.original.batchNumber}</span>,
  },
  {
    id: "supplier",
    header: "Supplier",
    cell: ({ row }) =>
      row.original.supplier ? (
        <div>
          <div className="text-sm">{row.original.supplier.name ?? "—"}</div>
          {row.original.supplier.gstin && (
            <div className="text-xs text-muted-foreground font-mono">
              {row.original.supplier.gstin}
            </div>
          )}
        </div>
      ) : (
        <span className="text-muted-foreground text-sm">—</span>
      ),
  },
  {
    accessorKey: "expiryDate",
    header: "Expiry",
    cell: ({ row }) => (
      <Badge variant={expiryTone(row.original.daysToExpiry)}>
        {fmtDate(row.original.expiryDate)}
      </Badge>
    ),
  },
  {
    id: "quantities",
    header: "Received / Sold",
    cell: ({ row }) => (
      <span className="text-sm">
        {row.original.quantities.received} / {row.original.quantities.sold}
      </span>
    ),
  },
  {
    id: "remaining",
    header: "Remaining",
    cell: ({ row }) => (
      <span className="font-medium">{row.original.quantities.remaining}</span>
    ),
  },
  {
    accessorKey: "stockStatus",
    header: "Status",
    cell: ({ row }) => {
      const meta = STOCK_STATUS_META[row.original.stockStatus];
      return <Badge variant={meta.variant}>{meta.label}</Badge>;
    },
  },
];

export function TraceabilityLedger() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"" | TraceabilityStockStatus>("");
  const [batchNumber, setBatchNumber] = useState("");
  const [supplierGstin, setSupplierGstin] = useState("");
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20,
  });
  const [selectedBatchId, setSelectedBatchId] = useState<number | null>(null);

  const debouncedSearch = useDebounce(search, 350);
  const debouncedBatch = useDebounce(batchNumber, 350);
  const debouncedGstin = useDebounce(supplierGstin, 350);

  const params = useMemo<TraceabilityQueryParams>(
    () => ({
      page: pagination.pageIndex + 1,
      pageSize: pagination.pageSize,
      search: debouncedSearch || undefined,
      status: status || undefined,
      batchNumber: debouncedBatch || undefined,
      supplierGstin: debouncedGstin || undefined,
    }),
    [pagination, debouncedSearch, status, debouncedBatch, debouncedGstin],
  );

  const { data, isLoading, isFetching, isError } = useTraceabilityBatches(params);

  const resetToFirstPage = () => setPagination((p) => ({ ...p, pageIndex: 0 }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold">Traceability</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Batch-level stock ledger: who supplied each batch, how much arrived, what
          sold online vs at the counter, and what is left.
        </p>
      </div>

      {/* Filters */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex items-center gap-2 border rounded-md px-3 py-2 bg-background">
          <Search size={14} className="text-muted-foreground shrink-0" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              resetToFirstPage();
            }}
            placeholder="Medicine, supplier, invoice…"
            className="outline-none text-sm w-full bg-transparent"
            aria-label="Search traceability"
          />
        </div>
        <div className="flex items-center gap-2 border rounded-md px-3 py-2 bg-background">
          <input
            value={batchNumber}
            onChange={(e) => {
              setBatchNumber(e.target.value);
              resetToFirstPage();
            }}
            placeholder="Batch number"
            className="outline-none text-sm w-full bg-transparent"
            aria-label="Filter by batch number"
          />
        </div>
        <div className="flex items-center gap-2 border rounded-md px-3 py-2 bg-background">
          <input
            value={supplierGstin}
            onChange={(e) => {
              setSupplierGstin(e.target.value);
              resetToFirstPage();
            }}
            placeholder="Supplier GSTIN"
            className="outline-none text-sm w-full bg-transparent"
            aria-label="Filter by supplier GSTIN"
          />
        </div>
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as "" | TraceabilityStockStatus);
            resetToFirstPage();
          }}
          className="border rounded-md px-3 py-2 text-sm bg-background outline-none"
          aria-label="Filter by stock status"
        >
          {STATUS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {isError ? (
        <div className="rounded-xl border border-dashed p-16 flex flex-col items-center justify-center text-center">
          <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center mb-4">
            <FileSearch size={20} className="text-muted-foreground" />
          </div>
          <h3 className="font-semibold mb-1">Traceability API not connected</h3>
          <p className="text-sm text-muted-foreground max-w-sm">
            Start the backend server and make sure you are signed in as ADMIN.
          </p>
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={data?.data ?? []}
          isLoading={isLoading || isFetching}
          manualPagination
          pageCount={data?.meta.totalPages ?? 0}
          pagination={pagination}
          onPaginationChange={setPagination}
          onRowClick={(batch) => setSelectedBatchId(batch.id)}
        />
      )}

      <TraceabilityDetailSheet
        batchId={selectedBatchId}
        onOpenChange={(open) => !open && setSelectedBatchId(null)}
      />
    </div>
  );
}
