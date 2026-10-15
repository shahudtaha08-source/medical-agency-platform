"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { AlertTriangle, FileText, Eye, Download } from "lucide-react";
import { DataTable } from "@/components/data-table/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { InvoiceRegisterQuery, InvoiceRegisterItem } from "@/types/invoice";
import { useInvoiceRegister } from "@/hooks/use-invoice-register";
import { invoiceRegisterError } from "@/services/invoice.service";
import { usePdfDownload } from "@/hooks/use-pdf-download";
import { RegisterFilterBar } from "@/components/registers/register-filter-bar";
import type { RegisterFilterField } from "@/components/registers/register-filter-bar";
import { fmtDate, fmtINR } from "@/components/orders/order-format";

const FILTER_FIELDS: RegisterFilterField[] = [
  { key: "invoiceNumber", label: "Invoice number", placeholder: "e.g. INV/2026-27/000001", type: "text" },
  { key: "orderId", label: "Order id", type: "number" },
  { key: "customerEmail", label: "Buyer email", placeholder: "e.g. customer@example.com", type: "text" },
  { key: "fromDate", label: "Issued from", type: "date" },
  { key: "toDate", label: "Issued to", type: "date" },
];

function buildQuery(raw: Record<string, string>): InvoiceRegisterQuery {
  const q: InvoiceRegisterQuery = {};
  if (raw.invoiceNumber) q.invoiceNumber = raw.invoiceNumber;
  if (raw.orderId) q.orderId = Number(raw.orderId);
  if (raw.customerEmail) q.customerEmail = raw.customerEmail;
  if (raw.fromDate) q.fromDate = raw.fromDate;
  if (raw.toDate) q.toDate = raw.toDate;
  return q;
}

/** STAFF/ADMIN invoice register (Phase 5.11) — read-only, server-side
 *  paginated. Row click opens the order; actions open/download the invoice. */
export function InvoiceRegister({ basePath }: { basePath: string }) {
  const router = useRouter();
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 });
  const [applied, setApplied] = useState<InvoiceRegisterQuery>({});
  const { downloading, error, download, dismissError } = usePdfDownload();

  const { data, isLoading, isError, error: queryError } = useInvoiceRegister({
    page: pagination.pageIndex + 1,
    pageSize: pagination.pageSize,
    ...applied,
  });
  const invoices = data?.data ?? [];

  const columns = useMemo<ColumnDef<InvoiceRegisterItem>[]>(
    () => [
      {
        accessorKey: "invoiceNumber",
        header: "Invoice",
        cell: ({ row }) => <span className="font-medium">{row.original.invoiceNumber}</span>,
      },
      {
        accessorKey: "orderId",
        header: "Order",
        cell: ({ row }) => <span className="font-medium">#{row.original.orderId}</span>,
      },
      {
        id: "buyer",
        header: "Buyer",
        cell: ({ row }) => (
          <div className="min-w-0 max-w-64">
            <p className="font-medium truncate">{row.original.buyerFullName ?? "—"}</p>
            {row.original.buyerEmail && <p className="text-xs text-muted-foreground truncate">{row.original.buyerEmail}</p>}
          </div>
        ),
      },
      {
        accessorKey: "taxMode",
        header: "Tax",
        cell: ({ row }) => <Badge variant="outline">{row.original.taxMode}</Badge>,
      },
      {
        accessorKey: "invoiceDate",
        header: "Issued",
        cell: ({ row }) => fmtDate(row.original.invoiceDate),
      },
      {
        accessorKey: "taxableAmount",
        header: "Taxable",
        cell: ({ row }) => fmtINR(row.original.taxableAmount),
      },
      {
        accessorKey: "totalTax",
        header: "Tax",
        cell: ({ row }) => fmtINR(row.original.totalTax),
      },
      {
        accessorKey: "totalAmount",
        header: "Total",
        cell: ({ row }) => <span className="font-medium">{fmtINR(row.original.totalAmount)}</span>,
      },
      {
        id: "actions",
        header: "Actions",
        cell: ({ row }) => (
          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Open order ${row.original.orderId}`}
              onClick={() => router.push(`${basePath}/${row.original.orderId}`)}
            >
              <Eye size={14} />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Download ${row.original.invoiceNumber} PDF`}
              disabled={downloading}
              onClick={() => {
                dismissError();
                void download({
                  url: `/orders/${row.original.orderId}/invoice/pdf`,
                  fallbackFilename: `${row.original.invoiceNumber}.pdf`,
                });
              }}
            >
              <Download size={14} />
            </Button>
          </div>
        ),
      },
    ],
    [basePath, router, downloading, download, dismissError],
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-semibold">Invoices</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Frozen GST invoices across all orders — read-only. Row click opens the order; the download button
          streams the invoice PDF.
        </p>
      </div>

      <RegisterFilterBar
        fields={FILTER_FIELDS}
        filteredLabel="Invoice register filters"
        onApply={(raw) => {
          setApplied(buildQuery(raw));
          setPagination((p) => ({ ...p, pageIndex: 0 }));
        }}
        onReset={() => {
          setApplied({});
          setPagination((p) => ({ ...p, pageIndex: 0 }));
        }}
      />

      {isError && (
        <Card className="border-destructive/30">
          <CardContent className="flex flex-col items-center gap-2 py-8 text-center">
            <AlertTriangle size={24} className="text-muted-foreground" />
            <p className="text-sm font-medium">Could not load the invoice register</p>
            <p className="max-w-sm text-xs text-muted-foreground">{invoiceRegisterError(queryError)}</p>
          </CardContent>
        </Card>
      )}

      {error && (
        <Card className="border-destructive/30">
          <CardContent className="flex items-start gap-2 py-3 text-sm text-destructive">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <p>{error}</p>
          </CardContent>
        </Card>
      )}

      {!isError && !isLoading && invoices.length === 0 && (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <FileText size={28} className="text-muted-foreground" />
            <p className="text-sm font-medium">No invoices match</p>
            <p className="text-xs text-muted-foreground">
              Invoices are created internally by the backend when an order is invoiced. Adjust the filters or check
              back later.
            </p>
          </CardContent>
        </Card>
      )}

      {!isError && data && invoices.length > 0 && (
        <>
          <p className="text-xs text-muted-foreground">
            {data.meta.total} invoice{data.meta.total === 1 ? "" : "s"}
            {Object.keys(applied).length > 0 ? " after filtering" : ""}
          </p>
          <DataTable
            columns={columns}
            data={invoices}
            isLoading={isLoading}
            manualPagination
            pageCount={data?.meta.totalPages ?? 0}
            pagination={pagination}
            onPaginationChange={setPagination}
            onRowClick={(invoice) => router.push(`${basePath}/${invoice.orderId}`)}
          />
        </>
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