"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ChevronLeft, ChevronRight, FileUp, RefreshCw, Search } from "lucide-react";
import { useStockReceipts } from "@/hooks/use-stock-receipts";
import { stockReceiptListError, stockReceiptUploadError, STOCK_RECEIPT_MAX_BYTES } from "@/services/stock-receipts.service";
import { useUploadStockReceipt } from "@/hooks/use-stock-receipts";
import { useAuthStore } from "@/store/auth-store";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  formatBytes,
  formatDate,
  statusLabel,
  statusVariant,
} from "@/components/stock-receipts/receipt-format";
import type { ReceiptStatus } from "@/types/stock-receipt";

/**
 * Supplier bills — the list screen, shared verbatim by staff and admin.
 *
 * The only write action here is UPLOAD, and an upload never changes stock: it
 * creates a receipt that lands in review. The owner still has to approve it.
 * That is why the button says "Upload for review" rather than anything that
 * sounds like receiving goods.
 */

/** Status tabs. `ALL` is not a status; it is the absence of a filter. */
const FILTERS: { key: string; label: string; status?: ReceiptStatus }[] = [
  { key: "ALL", label: "All" },
  { key: "REVIEW_REQUIRED", label: "Needs review", status: "REVIEW_REQUIRED" },
  { key: "PENDING_APPROVAL", label: "Awaiting owner", status: "PENDING_APPROVAL" },
  { key: "FAILED", label: "Extraction failed", status: "FAILED" },
  { key: "REJECTED", label: "Rejected", status: "REJECTED" },
  { key: "APPROVED", label: "Approved", status: "APPROVED" },
];

const PAGE_SIZE = 20;
const MAX_LABEL = "15 MB";

export function StockReceiptList({ basePath }: { basePath: string }) {
  const router = useRouter();
  const role = useAuthStore((s) => s.user?.role);
  const isOwner = role === "ADMIN";

  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState("ALL");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const upload = useUploadStockReceipt();
  const activeFilter = FILTERS.find((f) => f.key === filter);
  const { data, isLoading, isError, error, refetch } = useStockReceipts({
    page,
    pageSize: PAGE_SIZE,
    ...(activeFilter?.status ? { status: activeFilter.status } : {}),
    ...(search ? { search } : {}),
  });

  const isOversized = file !== null && file.size > STOCK_RECEIPT_MAX_BYTES;

  function handleFilterChange(key: string) {
    setFilter(key);
    setPage(1);
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSearch(searchInput.trim());
    setPage(1);
  }

  function handleUpload() {
    if (!file || isOversized || upload.isPending) return;
    setUploadError(null);
    upload.mutate(file, {
      onSuccess: (receipt) => {
        setFile(null);
        // Straight into the review screen: the upload's whole purpose is the
        // correction step that follows it.
        router.push(`${basePath}/${receipt.id}`);
      },
      onError: (err) => setUploadError(stockReceiptUploadError(err)),
    });
  }

  const rows = data?.data ?? [];
  const meta = data?.meta;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">Supplier Bills</h1>
          <p className="text-sm text-muted-foreground">
            Upload a bill, review what was read from it, then send it to the owner for approval.
            Stock only moves when the owner approves.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isLoading}>
          <RefreshCw size={14} /> Refresh
        </Button>
      </div>

      {/* ---- Upload ---- */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Upload a bill</CardTitle>
          <CardDescription>
            PDF or plain text up to {MAX_LABEL}. Scanned images need a configured OCR provider;
            a bill that cannot be read still saves as a failed receipt you can retry or type in
            by hand. Nothing is added to stock at this stage.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Input
            type="file"
            accept=".pdf,.txt,.text,text/plain,application/pdf,image/*"
            className="max-w-md cursor-pointer"
            disabled={upload.isPending}
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setUploadError(null);
            }}
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={handleUpload} disabled={!file || isOversized || upload.isPending}>
              <FileUp size={14} />
              {upload.isPending ? "Reading bill…" : "Upload for review"}
            </Button>
            {isOversized && (
              <span className="text-xs text-destructive">
                That file is {formatBytes(file.size)}; the limit is {MAX_LABEL}.
              </span>
            )}
            {file && !isOversized && (
              <span className="text-xs text-muted-foreground">
                {file.name} · {formatBytes(file.size)}
              </span>
            )}
          </div>
          {uploadError && (
            <p className="flex items-start gap-2 text-xs text-destructive">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              {uploadError}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            No bill to upload? Enter it by hand from{" "}
            <Link href={`${basePath}/manual`} className="underline underline-offset-4">
              the manual entry screen
            </Link>
            .
          </p>
        </CardContent>
      </Card>

      {/* ---- Filters ---- */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-lg border p-1">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => handleFilterChange(f.key)}
              className={
                filter === f.key
                  ? "rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background transition-colors"
                  : "rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted"
              }
            >
              {f.label}
            </button>
          ))}
        </div>
        <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
          <div className="flex items-center gap-2 border rounded-md px-3 py-1.5 bg-background w-64">
            <Search size={14} className="text-muted-foreground shrink-0" />
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Receipt or invoice number…"
              className="outline-none text-sm w-full bg-transparent"
            />
          </div>
          <Button type="submit" variant="secondary" size="sm">
            Search
          </Button>
        </form>
      </div>

      {/* ---- Table ---- */}
      <Card>
        <CardContent className="p-0">
          {isLoading && <p className="p-6 text-sm text-muted-foreground">Loading bills…</p>}

          {isError && (
            <p className="flex items-center gap-2 p-6 text-sm text-destructive">
              <AlertTriangle size={14} /> {stockReceiptListError(error)}
            </p>
          )}

          {!isLoading && !isError && rows.length === 0 && (
            <p className="p-6 text-sm text-muted-foreground">No bills match this filter.</p>
          )}

          {rows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">Receipt</th>
                    <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">Supplier</th>
                    <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">Invoice</th>
                    <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">Lines</th>
                    <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">Status</th>
                    <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">Uploaded</th>
                    <th className="px-4 py-2.5" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="border-b last:border-0 hover:bg-muted/30">
                      <td className="px-4 py-2.5 font-medium tabular-nums">{row.receiptNumber}</td>
                      <td className="px-4 py-2.5">
                        {row.supplier?.name ?? row.supplierName ?? (
                          <span className="text-muted-foreground">Not resolved</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">
                        {row.invoiceNumber ?? (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">{row._count.items}</td>
                      <td className="px-4 py-2.5">
                        <Badge variant={statusVariant(row.status)}>{statusLabel(row.status)}</Badge>
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">
                        {formatDate(row.createdAt)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => router.push(`${basePath}/${row.id}`)}
                        >
                          {row.status === "PENDING_APPROVAL" && isOwner ? "Decide" : "Open"}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {meta && meta.totalPages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground tabular-nums">
            Page {meta.page} of {meta.totalPages} · {meta.total} bill{meta.total === 1 ? "" : "s"}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft size={14} /> Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= meta.totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next <ChevronRight size={14} />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
