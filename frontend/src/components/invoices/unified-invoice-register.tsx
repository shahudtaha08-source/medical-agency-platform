"use client";

import { useMemo, useState } from "react";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { AlertTriangle, Download, Eye, FileText } from "lucide-react";
import { DataTable } from "@/components/data-table/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type {
  UnifiedInvoiceRegisterItem,
  UnifiedInvoiceRegisterQuery,
  UnifiedRegisterSource,
} from "@/types/invoice";
import { useUnifiedInvoiceRegister } from "@/hooks/use-invoice-register";
import { unifiedRegisterError } from "@/services/invoice.service";
import { usePdfDownload } from "@/hooks/use-pdf-download";
import { RegisterFilterBar } from "@/components/registers/register-filter-bar";
import type { RegisterFilterField } from "@/components/registers/register-filter-bar";
import { fmtDate } from "@/components/orders/order-format";
import { InvoiceDetailSheet } from "./invoice-detail-sheet";

const FILTER_FIELDS: RegisterFilterField[] = [
  {
    key: "source",
    label: "Ledger",
    type: "select",
    options: [
      { value: "ONLINE", label: "Online invoices" },
      { value: "OFFLINE", label: "Counter sales" },
      { value: "PURCHASE", label: "Supplier bills" },
    ],
  },
  { key: "search", label: "Search", placeholder: "Number, name, email, GSTIN", type: "text" },
  { key: "fromDate", label: "From", type: "date" },
  { key: "toDate", label: "To", type: "date" },
];

const SOURCE_LABELS: Record<UnifiedRegisterSource, string> = {
  ONLINE: "Online",
  OFFLINE: "Counter",
  PURCHASE: "Purchase",
};

function buildQuery(raw: Record<string, string>): UnifiedInvoiceRegisterQuery {
  const q: UnifiedInvoiceRegisterQuery = {};
  if (raw.source) q.source = raw.source as UnifiedRegisterSource;
  if (raw.search) q.search = raw.search;
  if (raw.fromDate) q.fromDate = raw.fromDate;
  if (raw.toDate) q.toDate = raw.toDate;
  return q;
}

const fmtMoney = (value: string | null, currency: string) =>
  value === null
    ? "—"
    : `${currency === "INR" ? "₹" : ""}${Number(value).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;

/**
 * Unified document register (Phase 2.2) — one read-only timeline over online
 * invoices, counter sales and supplier bills. Rows carry their direction and
 * counterparty role explicitly; a null amount is shown as "—", never ₹0.00.
 * Row click (or the eye) opens the detail sheet with print / download / re-send.
 */
export function UnifiedInvoiceRegister() {
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 });
  const [applied, setApplied] = useState<UnifiedInvoiceRegisterQuery>({});
  const [selected, setSelected] = useState<UnifiedInvoiceRegisterItem | null>(null);
  const { downloading, error, download, dismissError } = usePdfDownload();

  const { data, isLoading, isError, error: queryError } = useUnifiedInvoiceRegister({
    page: pagination.pageIndex + 1,
    pageSize: pagination.pageSize,
    ...applied,
  });
  const rows = data?.data ?? [];

  const columns = useMemo<ColumnDef<UnifiedInvoiceRegisterItem>[]>(
    () => [
      {
        id: "document",
        header: "Document",
        cell: ({ row }) => (
          <div className="min-w-0">
            <Badge variant={row.original.direction === "PURCHASE" ? "warning" : "secondary"}>
              {SOURCE_LABELS[row.original.source]}
            </Badge>
            <p className="mt-1 font-medium">{row.original.documentNumber}</p>
          </div>
        ),
      },
      {
        id: "counterparty",
        header: "Counterparty",
        cell: ({ row }) => (
          <div className="min-w-0 max-w-56">
            <p className="text-xs text-muted-foreground">{row.original.counterpartyRole}</p>
            <p className="font-medium truncate">{row.original.counterparty.name ?? "—"}</p>
            {(row.original.counterparty.email ?? row.original.counterparty.gstin) && (
              <p className="text-xs text-muted-foreground truncate">
                {row.original.counterparty.email ?? row.original.counterparty.gstin}
              </p>
            )}
          </div>
        ),
      },
      {
        accessorKey: "documentDate",
        header: "Date",
        cell: ({ row }) => fmtDate(row.original.documentDate),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => <Badge variant="outline">{row.original.status}</Badge>,
      },
      {
        id: "amount",
        header: "Amount",
        cell: ({ row }) => (
          <span className="font-medium tabular-nums">
            {fmtMoney(row.original.amount, row.original.currency)}
          </span>
        ),
      },
      {
        id: "actions",
        header: "Actions",
        cell: ({ row }) => (
          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`View ${row.original.documentNumber}`}
              onClick={() => setSelected(row.original)}
            >
              <Eye size={14} />
            </Button>
            {row.original.source === "ONLINE" && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Download ${row.original.documentNumber} PDF`}
                disabled={downloading}
                onClick={() => {
                  dismissError();
                  void download({
                    url: `/invoices/${row.original.id}/pdf`,
                    fallbackFilename: `${row.original.documentNumber}.pdf`,
                  });
                }}
              >
                <Download size={14} />
              </Button>
            )}
          </div>
        ),
      },
    ],
    [downloading, download, dismissError],
  );

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-display text-xl font-semibold">All documents</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          One timeline across online invoices, counter sales and supplier bills — read-only. Open a
          row to print, download or re-send where the document supports it.
        </p>
      </div>

      <RegisterFilterBar
        fields={FILTER_FIELDS}
        filteredLabel="Unified register filters"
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
            <p className="text-sm font-medium">Could not load the document register</p>
            <p className="max-w-sm text-xs text-muted-foreground">{unifiedRegisterError(queryError)}</p>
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

      {!isError && !isLoading && rows.length === 0 && (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <FileText size={28} className="text-muted-foreground" />
            <p className="text-sm font-medium">No documents match</p>
            <p className="text-xs text-muted-foreground">
              Adjust the filters — online invoices, counter sales and supplier bills all appear here.
            </p>
          </CardContent>
        </Card>
      )}

      {!isError && data && rows.length > 0 && (
        <>
          <p className="text-xs text-muted-foreground">
            {data.meta.total} document{data.meta.total === 1 ? "" : "s"}
            {Object.keys(applied).length > 0 ? " after filtering" : ""}
          </p>
          <DataTable
            columns={columns}
            data={rows}
            isLoading={isLoading}
            manualPagination
            pageCount={data?.meta.totalPages ?? 0}
            pagination={pagination}
            onPaginationChange={setPagination}
            onRowClick={(row) => setSelected(row)}
          />
        </>
      )}

      <InvoiceDetailSheet
        row={selected}
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      />
    </div>
  );
}
