"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { AlertTriangle, FileText, Eye, Download } from "lucide-react";
import { DataTable } from "@/components/data-table/data-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { CreditNoteRegisterQuery, CreditNoteRegisterItem } from "@/types/credit-note";
import { useCreditNoteRegister } from "@/hooks/use-credit-note-register";
import { creditNoteRegisterError } from "@/services/credit-note.service";
import { usePdfDownload } from "@/hooks/use-pdf-download";
import { RegisterFilterBar } from "@/components/registers/register-filter-bar";
import type { RegisterFilterField } from "@/components/registers/register-filter-bar";
import { fmtDate, fmtINR } from "@/components/orders/order-format";

const FILTER_FIELDS: RegisterFilterField[] = [
  { key: "creditNoteNumber", label: "Credit-note no.", placeholder: "e.g. CN/2026-27/000001", type: "text" },
  { key: "invoiceNumber", label: "Original invoice no.", placeholder: "e.g. INV/2026-27/000001", type: "text" },
  { key: "orderId", label: "Order id", type: "number" },
  { key: "customerEmail", label: "Buyer email", placeholder: "e.g. customer@example.com", type: "text" },
  { key: "fromDate", label: "Issued from", type: "date" },
  { key: "toDate", label: "Issued to", type: "date" },
];

function buildQuery(raw: Record<string, string>): CreditNoteRegisterQuery {
  const q: CreditNoteRegisterQuery = {};
  if (raw.creditNoteNumber) q.creditNoteNumber = raw.creditNoteNumber;
  if (raw.invoiceNumber) q.invoiceNumber = raw.invoiceNumber;
  if (raw.orderId) q.orderId = Number(raw.orderId);
  if (raw.customerEmail) q.customerEmail = raw.customerEmail;
  if (raw.fromDate) q.fromDate = raw.fromDate;
  if (raw.toDate) q.toDate = raw.toDate;
  return q;
}

/** STAFF/ADMIN credit-note register (Phase 5.11) — read-only, server-side
 *  paginated. Row click opens the order; actions open/download the credit note. */
export function CreditNoteRegister({ basePath }: { basePath: string }) {
  const router = useRouter();
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 });
  const [applied, setApplied] = useState<CreditNoteRegisterQuery>({});
  const { downloading, error, download, dismissError } = usePdfDownload();

  const { data, isLoading, isError, error: queryError } = useCreditNoteRegister({
    page: pagination.pageIndex + 1,
    pageSize: pagination.pageSize,
    ...applied,
  });
  const creditNotes = data?.data ?? [];

  const columns = useMemo<ColumnDef<CreditNoteRegisterItem>[]>(
    () => [
      {
        accessorKey: "creditNoteNumber",
        header: "Credit note",
        cell: ({ row }) => <span className="font-medium">{row.original.creditNoteNumber}</span>,
      },
      {
        accessorKey: "originalInvoiceNumber",
        header: "Original invoice",
        cell: ({ row }) => <span className="font-medium">{row.original.originalInvoiceNumber}</span>,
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
          <div className="min-w-0 max-w-56">
            <p className="font-medium truncate">{row.original.buyerFullName ?? "—"}</p>
            {row.original.buyerEmail && <p className="text-xs text-muted-foreground truncate">{row.original.buyerEmail}</p>}
          </div>
        ),
      },
      {
        accessorKey: "issuedAt",
        header: "Issued",
        cell: ({ row }) => fmtDate(row.original.issuedAt),
      },
      {
        accessorKey: "totalTax",
        header: "Tax reversed",
        cell: ({ row }) => fmtINR(row.original.totalTax),
      },
      {
        accessorKey: "totalAmount",
        header: "Total reversed",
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
              aria-label={`Download ${row.original.creditNoteNumber} PDF`}
              disabled={downloading}
              onClick={() => {
                dismissError();
                void download({
                  url: `/orders/${row.original.orderId}/credit-note/pdf`,
                  fallbackFilename: `${row.original.creditNoteNumber}.pdf`,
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
        <h1 className="font-display text-2xl font-semibold">Credit Notes</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Immutable refund credit notes across all orders — read-only. Row click opens the order; the download
          button streams the credit-note PDF.
        </p>
      </div>

      <RegisterFilterBar
        fields={FILTER_FIELDS}
        filteredLabel="Credit-note register filters"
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
            <p className="text-sm font-medium">Could not load the credit-note register</p>
            <p className="max-w-sm text-xs text-muted-foreground">{creditNoteRegisterError(queryError)}</p>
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

      {!isError && !isLoading && creditNotes.length === 0 && (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <FileText size={28} className="text-muted-foreground" />
            <p className="text-sm font-medium">No credit notes match</p>
            <p className="text-xs text-muted-foreground">
              A credit note is created by the backend after an order&apos;s payment is fully refunded and its invoice
              is valid. Adjust the filters or check back later.
            </p>
          </CardContent>
        </Card>
      )}

      {!isError && data && creditNotes.length > 0 && (
        <>
          <p className="text-xs text-muted-foreground">
            {data.meta.total} credit note{data.meta.total === 1 ? "" : "s"}
            {Object.keys(applied).length > 0 ? " after filtering" : ""}
          </p>
          <DataTable
            columns={columns}
            data={creditNotes}
            isLoading={isLoading}
            manualPagination
            pageCount={data?.meta.totalPages ?? 0}
            pagination={pagination}
            onPaginationChange={setPagination}
            onRowClick={(cn) => router.push(`${basePath}/${cn.orderId}`)}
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