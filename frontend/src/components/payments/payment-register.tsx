"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { AlertTriangle, Eye, Wallet } from "lucide-react";
import { DataTable } from "@/components/data-table/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { PaymentRegisterQuery, PaymentRegisterItem, PaymentProvider, PaymentStatus } from "@/types/payment";
import { usePaymentRegister } from "@/hooks/use-payment-register";
import { paymentRegisterError } from "@/services/payments.service";
import { RegisterFilterBar } from "@/components/registers/register-filter-bar";
import type { RegisterFilterField } from "@/components/registers/register-filter-bar";
import { fmtDate, fmtINR, fmtPaymentStatus, paymentStatusVariant, PAYMENT_STATUS_LABELS } from "@/components/orders/order-format";

const STATUS_OPTIONS: Array<{ value: string; label: string }> = (Object.keys(PAYMENT_STATUS_LABELS) as PaymentStatus[]).map(
  (status) => ({ value: status, label: PAYMENT_STATUS_LABELS[status] }),
);
const PROVIDER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "MANUAL", label: "Manual" },
  { value: "RAZORPAY", label: "Razorpay" },
];

const FILTER_FIELDS: RegisterFilterField[] = [
  { key: "status", label: "Status", type: "select", options: STATUS_OPTIONS },
  { key: "provider", label: "Provider", type: "select", options: PROVIDER_OPTIONS },
  { key: "orderId", label: "Order id", type: "number" },
  { key: "paymentId", label: "Payment id", type: "number" },
  { key: "fromDate", label: "Created from", type: "date" },
  { key: "toDate", label: "Created to", type: "date" },
];

function buildQuery(raw: Record<string, string>): PaymentRegisterQuery {
  const q: PaymentRegisterQuery = {};
  if (raw.status) q.status = raw.status as PaymentStatus;
  if (raw.provider) q.provider = raw.provider as PaymentProvider;
  if (raw.orderId) q.orderId = Number(raw.orderId);
  if (raw.paymentId) q.paymentId = Number(raw.paymentId);
  if (raw.fromDate) q.fromDate = raw.fromDate;
  if (raw.toDate) q.toDate = raw.toDate;
  return q;
}

/** STAFF/ADMIN payment/refund reconciliation register (Phase 5.11) —
 *  read-only, server-side paginated. Row click opens the order. */
export function PaymentRegister({ basePath }: { basePath: string }) {
  const router = useRouter();
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 });
  const [applied, setApplied] = useState<PaymentRegisterQuery>({});

  const { data, isLoading, isError, error: queryError } = usePaymentRegister({
    page: pagination.pageIndex + 1,
    pageSize: pagination.pageSize,
    ...applied,
  });
  const payments = data?.data ?? [];

  const columns = useMemo<ColumnDef<PaymentRegisterItem>[]>(
    () => [
      {
        accessorKey: "paymentId",
        header: "Payment",
        cell: ({ row }) => <span className="font-medium">#{row.original.paymentId}</span>,
      },
      {
        accessorKey: "orderId",
        header: "Order",
        cell: ({ row }) => <span className="font-medium">#{row.original.orderId}</span>,
      },
      {
        accessorKey: "amount",
        header: "Amount",
        cell: ({ row }) => <span className="font-medium">{fmtINR(row.original.amount)}</span>,
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => (
          <Badge variant={paymentStatusVariant(row.original.status)}>{fmtPaymentStatus(row.original.status)}</Badge>
        ),
      },
      {
        accessorKey: "provider",
        header: "Provider",
        cell: ({ row }) => <Badge variant="outline">{row.original.provider}</Badge>,
      },
      {
        accessorKey: "providerPaymentId",
        header: "Provider payment",
        cell: ({ row }) => (
          <span className="font-mono text-xs text-muted-foreground">{row.original.providerPaymentId ?? "—"}</span>
        ),
      },
      {
        id: "refund",
        header: "Refund",
        cell: ({ row }) => {
          const p = row.original;
          if (p.status !== "REFUNDED" || !p.refundedAt) return <span className="text-muted-foreground">—</span>;
          return (
            <div className="min-w-0 max-w-56">
              <p className="text-xs font-medium truncate">{p.providerRefundId ?? "—"}</p>
              <p className="text-xs text-muted-foreground">
                {p.refundAmount ? fmtINR(p.refundAmount) : "—"} · {fmtDate(p.refundedAt)}
              </p>
            </div>
          );
        },
      },
      {
        accessorKey: "createdAt",
        header: "Created",
        cell: ({ row }) => fmtDate(row.original.createdAt),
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
          </div>
        ),
      },
    ],
    [basePath, router],
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-semibold">Payments</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Payment and refund reconciliation register — read-only. Refunded rows show the provider refund id, amount,
          and timestamp recorded by the backend.
        </p>
      </div>

      <RegisterFilterBar
        fields={FILTER_FIELDS}
        filteredLabel="Payment register filters"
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
            <p className="text-sm font-medium">Could not load the payment register</p>
            <p className="max-w-sm text-xs text-muted-foreground">{paymentRegisterError(queryError)}</p>
          </CardContent>
        </Card>
      )}

      {!isError && !isLoading && payments.length === 0 && (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <Wallet size={28} className="text-muted-foreground" />
            <p className="text-sm font-medium">No payments match</p>
            <p className="text-xs text-muted-foreground">
              Payments appear here once customers initiate checkout. Adjust the filters or check back later.
            </p>
          </CardContent>
        </Card>
      )}

      {!isError && data && payments.length > 0 && (
        <>
          <p className="text-xs text-muted-foreground">
            {data.meta.total} payment{data.meta.total === 1 ? "" : "s"}
            {Object.keys(applied).length > 0 ? " after filtering" : ""}
          </p>
          <DataTable
            columns={columns}
            data={payments}
            isLoading={isLoading}
            manualPagination
            pageCount={data?.meta.totalPages ?? 0}
            pagination={pagination}
            onPaginationChange={setPagination}
            onRowClick={(payment) => router.push(`${basePath}/${payment.orderId}`)}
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