"use client";

import { useMemo, useState } from "react";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { Plus, Search, ReceiptText } from "lucide-react";
import { DataTable } from "@/components/data-table/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useDebounce } from "@/hooks/use-debounce";
import { useOfflineSales } from "@/hooks/use-offline-sales";
import { useAuthStore } from "@/store/auth-store";
import { CounterSaleForm } from "@/components/offline-sales/counter-sale-form";
import { OfflineSaleDetailSheet } from "@/components/offline-sales/offline-sale-detail-sheet";
import type { OfflineSale, OfflineSaleStatus } from "@/types/offline-sale";

const fmtINR = (value: number) =>
  "₹" +
  Number(value).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtDateTime = (value: string) =>
  new Date(value).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const STATUS_OPTIONS: Array<{ value: "" | OfflineSaleStatus; label: string }> = [
  { value: "", label: "All statuses" },
  { value: "RECORDED", label: "Recorded" },
  { value: "VOID", label: "Voided" },
];

const columns: ColumnDef<OfflineSale>[] = [
  {
    accessorKey: "referenceNumber",
    header: "Reference",
    cell: ({ row }) => (
      <span className="font-mono text-sm font-medium">{row.original.referenceNumber}</span>
    ),
  },
  {
    accessorKey: "createdAt",
    header: "Date",
    cell: ({ row }) => (
      <span className="text-sm">{fmtDateTime(row.original.createdAt)}</span>
    ),
  },
  {
    id: "customer",
    header: "Customer",
    cell: ({ row }) =>
      row.original.customer.name || row.original.customer.phone ? (
        <div>
          <div className="text-sm">{row.original.customer.name ?? "—"}</div>
          {row.original.customer.phone && (
            <div className="text-xs text-muted-foreground">{row.original.customer.phone}</div>
          )}
        </div>
      ) : (
        <span className="text-muted-foreground text-sm">Walk-in</span>
      ),
  },
  {
    accessorKey: "lineCount",
    header: "Lines",
    cell: ({ row }) => <span className="text-sm">{row.original.lineCount}</span>,
  },
  {
    id: "total",
    header: "Total",
    cell: ({ row }) => (
      <span className="font-medium">{fmtINR(row.original.totals.grandTotal)}</span>
    ),
  },
  {
    id: "recordedBy",
    header: "Recorded by",
    cell: ({ row }) => (
      <span className="text-xs text-muted-foreground">
        {row.original.recordedBy.name ?? row.original.recordedBy.email}
      </span>
    ),
  },
  {
    accessorKey: "status",
    header: "Status",
    cell: ({ row }) =>
      row.original.status === "VOID" ? (
        <Badge variant="destructive">Voided</Badge>
      ) : (
        <Badge variant="success">Recorded</Badge>
      ),
  },
];

interface OfflineSalesRegisterProps {
  /** Override the void capability (defaults to the signed-in role). */
  canVoid?: boolean;
}

/**
 * Counter-sale register (STAFF + ADMIN). Recording a sale writes real stock
 * through the shared allocator; voiding is ADMIN-only and appends a reversal.
 */
export function OfflineSalesRegister({ canVoid }: OfflineSalesRegisterProps) {
  const role = useAuthStore((s) => s.user?.role);
  const allowVoid = canVoid ?? role === "ADMIN";

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"" | OfflineSaleStatus>("");
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20,
  });
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedSaleId, setSelectedSaleId] = useState<number | null>(null);

  const debouncedSearch = useDebounce(search, 350);

  const params = useMemo(
    () => ({
      page: pagination.pageIndex + 1,
      pageSize: pagination.pageSize,
      search: debouncedSearch || undefined,
      status: status || undefined,
    }),
    [pagination, debouncedSearch, status],
  );

  const { data, isLoading, isFetching, isError } = useOfflineSales(params);

  const resetToFirstPage = () => setPagination((p) => ({ ...p, pageIndex: 0 }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold">Counter Sales</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Record walk-in sales. Stock is deducted from the same batches the
            website sells from.
          </p>
        </div>
        <Button
          size="sm"
          className="gap-1.5"
          onClick={() => setCreateOpen(true)}
        >
          <Plus size={14} /> New sale
        </Button>
      </div>

      <div className="flex flex-wrap gap-3">
        <div className="flex items-center gap-2 border rounded-md px-3 py-2 bg-background flex-1 min-w-[220px]">
          <Search size={14} className="text-muted-foreground shrink-0" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              resetToFirstPage();
            }}
            placeholder="Search reference, customer name or phone…"
            className="outline-none text-sm w-full bg-transparent"
            aria-label="Search counter sales"
          />
        </div>
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as "" | OfflineSaleStatus);
            resetToFirstPage();
          }}
          className="border rounded-md px-3 py-2 text-sm bg-background outline-none"
          aria-label="Filter by status"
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
            <ReceiptText size={20} className="text-muted-foreground" />
          </div>
          <h3 className="font-semibold mb-1">Counter-sales API not connected</h3>
          <p className="text-sm text-muted-foreground max-w-sm">
            Start the backend server and make sure you are signed in as STAFF or ADMIN.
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
          onRowClick={(sale) => setSelectedSaleId(sale.id)}
        />
      )}

      {/* New sale */}
      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent className="max-w-2xl">
          <SheetHeader>
            <SheetTitle>New counter sale</SheetTitle>
            <SheetDescription>
              Choose products from the shop catalogue. Batch allocation is
              automatic (earliest expiry first).
            </SheetDescription>
          </SheetHeader>
          <CounterSaleForm
            onCreated={() => undefined}
            onCancel={() => setCreateOpen(false)}
          />
        </SheetContent>
      </Sheet>

      {/* Detail / void */}
      <OfflineSaleDetailSheet
        saleId={selectedSaleId}
        canVoid={allowVoid}
        onOpenChange={(open) => !open && setSelectedSaleId(null)}
      />
    </div>
  );
}
