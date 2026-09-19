"use client";

import { Fragment, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  FileUp,
  Info,
  Table2,
  UploadCloud,
  X,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useCatalogImportPreview } from "@/hooks/use-catalog-import";
import {
  CATALOG_IMPORT_MAX_BYTES,
  catalogImportPreviewError,
} from "@/services/catalog-import.service";
import { cn } from "@/lib/utils";
import type {
  CatalogImportPreview,
  CatalogMatchCandidate,
  CatalogMatchStatus,
  CatalogPreviewRow,
} from "@/types/catalog-import";

type RowFilter = "ALL" | "MATCHED" | "AMBIGUOUS" | "UNMATCHED" | "INVALID";

const MAX_LABEL = "10 MB";

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const fmtINR = (value: number | null | undefined) =>
  value == null || Number.isNaN(value)
    ? "—"
    : "₹" + value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function matchBadgeVariant(status: CatalogMatchStatus) {
  switch (status) {
    case "MATCHED":
      return "success";
    case "AMBIGUOUS":
      return "warning";
    case "UNMATCHED":
      return "secondary";
    default:
      return "outline";
  }
}

function matchBadgeLabel(status: CatalogMatchStatus) {
  switch (status) {
    case "MATCHED":
      return "Matched";
    case "AMBIGUOUS":
      return "Ambiguous";
    case "UNMATCHED":
      return "Unmatched";
    default:
      return "Unknown";
  }
}

function clientName(row: CatalogPreviewRow): string | null {
  return row.normalized?.name ?? row.row?.name ?? null;
}

function clientManufacturer(row: CatalogPreviewRow): string | null {
  return row.normalized?.manufacturerName ?? row.row?.manufacturerName ?? null;
}

function clientSku(row: CatalogPreviewRow): string | null {
  return row.normalized?.clientSku ?? row.row?.clientSku ?? null;
}

/** One AMBIGUOUS candidate master medicine — never labeled "best match". */
function CandidateItem({ candidate }: { candidate: CatalogMatchCandidate }) {
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm rounded-md border bg-background px-3 py-2">
      <span className="font-medium">{candidate.name}</span>
      <span className="text-xs text-muted-foreground">
        {candidate.manufacturerName} · {candidate.packSizeRaw}
      </span>
      <span className="text-xs text-muted-foreground">Master #{candidate.medicineId}</span>
    </li>
  );
}

/** Expanded detail for one preview row — status-specific and read-only. */
function RowDetail({ row }: { row: CatalogPreviewRow }) {
  const { match, importable } = row;

  if (!importable) {
    return (
      <div className="space-y-2">
        <p className="text-xs font-semibold tracking-wide text-destructive uppercase">
          Validation errors
        </p>
        {row.errors.length === 0 ? (
          <p className="text-xs text-muted-foreground">This row could not be imported.</p>
        ) : (
          <ul className="space-y-1">
            {row.errors.map((e, i) => (
              <li key={i} className="flex items-start gap-2 text-xs text-muted-foreground">
                <XCircle size={13} className="shrink-0 mt-0.5 text-destructive" />
                <span>
                  <span className="font-medium text-destructive">{e.field}</span> — {e.reason}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (match?.status === "MATCHED") {
    return (
      <div className="space-y-2.5">
        <p className="text-xs font-semibold tracking-wide text-emerald-600 dark:text-emerald-400 uppercase">
          Matched master medicine
        </p>
        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-2 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">Medicine name</dt>
            <dd className="font-medium break-words">{match.medicineName ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Manufacturer</dt>
            <dd className="break-words">{match.manufacturerName ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Pack size</dt>
            <dd>{match.packSizeRaw ?? "—"}</dd>
          </div>
        </dl>
        {match.medicineId != null && (
          <p className="text-xs text-muted-foreground">Master Medicine #{match.medicineId}</p>
        )}
        {match.reason && <p className="text-xs text-muted-foreground">{match.reason}</p>}
      </div>
    );
  }

  if (match?.status === "AMBIGUOUS") {
    return (
      <div className="space-y-2.5">
        <div className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
          Multiple master medicines match this row. Human review required. No match has been
          selected.
        </div>
        {match.reason && <p className="text-xs text-muted-foreground">{match.reason}</p>}
        {match.candidates.length > 0 && (
          <div>
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Candidate master medicines
            </p>
            <ul className="mt-1.5 space-y-1">
              {match.candidates.map((c) => (
                <CandidateItem key={c.medicineId} candidate={c} />
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <AlertTriangle size={14} className="shrink-0" />
        No master medicine matched this row.
      </p>
      {match?.reason && <p className="text-xs text-muted-foreground">{match.reason}</p>}
    </div>
  );
}

/**
 * Shared Staff/Admin Catalog Import PREVIEW page.
 *
 * Upload a client catalog CSV → POST /api/catalog-import/preview → review the
 * server-generated MATCHED / AMBIGUOUS / UNMATCHED / INVALID breakdown.
 * PREVIEW ONLY: there is no import/commit/publish action anywhere on this page
 * and nothing is ever written to the database from here.
 */
export function CatalogImportPreview() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<CatalogImportPreview | null>(null);
  const [filter, setFilter] = useState<RowFilter>("ALL");
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());

  const previewMutation = useCatalogImportPreview();
  const isPending = previewMutation.isPending;

  const isOversized = file !== null && file.size > CATALOG_IMPORT_MAX_BYTES;
  const canUpload = file !== null && !isOversized && !isPending;

  function resetReview() {
    setPreview(null);
    setExpanded(new Set());
    setFilter("ALL");
    previewMutation.reset();
  }

  function handleSelect(next: File | null) {
    setFile(next);
    // A new file invalidates any previous review so the preview always
    // corresponds to the currently selected file.
    resetReview();
  }

  function handleInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const next = e.target.files?.[0] ?? null;
    if (next) handleSelect(next);
  }

  function handleRemoveFile() {
    if (inputRef.current) inputRef.current.value = "";
    handleSelect(null);
  }

  function handleUpload() {
    if (!file || isOversized || isPending) return;
    previewMutation.mutate(file, {
      onSuccess: (data) => {
        setPreview(data);
        setExpanded(new Set());
        setFilter("ALL");
      },
    });
  }

  function toggleExpand(rowNumber: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(rowNumber)) next.delete(rowNumber);
      else next.add(rowNumber);
      return next;
    });
  }

  const visibleRows = useMemo(() => {
    if (!preview) return [];
    if (filter === "ALL") return preview.rows;
    if (filter === "INVALID") return preview.rows.filter((r) => !r.importable);
    return preview.rows.filter((r) => r.importable && r.match?.status === filter);
  }, [preview, filter]);

  const summaryItems = preview
    ? [
        { label: "Total rows", value: preview.totalRows },
        { label: "Valid rows", value: preview.validRows },
        { label: "Invalid rows", value: preview.invalidRows },
        {
          label: "Matched",
          value: preview.matchedRows,
          tone: "text-emerald-700 dark:text-emerald-400",
        },
        {
          label: "Ambiguous",
          value: preview.ambiguousRows,
          tone: "text-amber-700 dark:text-amber-400",
        },
        { label: "Unmatched", value: preview.unmatchedRows, tone: "text-muted-foreground" },
      ]
    : [];

  const filterTabs: { key: RowFilter; label: string; count: number }[] = [
    { key: "ALL", label: "All", count: preview?.rows.length ?? 0 },
    { key: "MATCHED", label: "Matched", count: preview?.matchedRows ?? 0 },
    { key: "AMBIGUOUS", label: "Ambiguous", count: preview?.ambiguousRows ?? 0 },
    { key: "UNMATCHED", label: "Unmatched", count: preview?.unmatchedRows ?? 0 },
    { key: "INVALID", label: "Invalid", count: preview?.invalidRows ?? 0 },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="font-display text-2xl font-semibold">Catalog Import</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Upload a client catalog CSV and review how each row would be matched against the master
          catalog.
        </p>
      </div>

      {/* Preview-only notice */}
      <Card className="border-blue-500/30 bg-blue-500/5">
        <CardContent className="flex items-start gap-2 py-3">
          <Info size={16} className="shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" />
          <p className="text-sm text-blue-700 dark:text-blue-300">
            <strong>Preview only</strong> — no changes have been made. Nothing has been imported into
            the shop catalog or inventory.
          </p>
        </CardContent>
      </Card>

      {/* Upload card */}
      <Card>
        <CardContent className="space-y-4 pt-6">
          <input
            ref={inputRef}
            type="file"
            accept=".csv"
            className="hidden"
            disabled={isPending}
            onChange={handleInputChange}
          />

          {!file ? (
            <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed py-10 text-center">
              <UploadCloud size={28} className="text-muted-foreground" />
              <div>
                <p className="text-sm font-medium">Upload a client catalog CSV to generate a preview.</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Only .csv files up to {MAX_LABEL} are accepted. The server parses, validates and
                  master-matches every row — nothing is saved.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5"
                disabled={isPending}
                onClick={() => inputRef.current?.click()}
              >
                <FileUp size={14} /> Choose CSV file
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium truncate">{file.name}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{fmtBytes(file.size)}</p>
                {isOversized && (
                  <p className="mt-1.5 flex items-center gap-1.5 text-xs text-destructive">
                    <AlertTriangle size={13} />
                    This file is larger than {MAX_LABEL}. The maximum allowed size is {MAX_LABEL}.
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button type="button" variant="outline" size="sm" disabled={isPending} onClick={() => inputRef.current?.click()}>
                  Replace
                </Button>
                <Button type="button" variant="ghost" size="sm" disabled={isPending} onClick={handleRemoveFile}>
                  <X size={14} /> Remove
                </Button>
              </div>
            </div>
          )}

          <div className="flex items-center gap-3">
            <Button onClick={handleUpload} disabled={!canUpload}>
              {isPending ? "Generating preview…" : "Generate preview"}
            </Button>
            {isOversized && (
              <span className="text-xs text-destructive">Upload is blocked for this file size.</span>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Error */}
      {previewMutation.isError && (
        <Card className="border-destructive/30">
          <CardContent className="flex items-start gap-2 py-3">
            <AlertTriangle size={16} className="shrink-0 mt-0.5 text-destructive" />
            <div>
              <p className="text-sm font-medium text-destructive">Could not generate the preview</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {catalogImportPreviewError(previewMutation.error)}
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Loading state */}
      {isPending && (
        <div className="space-y-2">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-10 rounded bg-muted animate-pulse" />
          ))}
        </div>
      )}

      {/* Results */}
      {preview && (
        <div className="space-y-6">
          {/* Summary */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {summaryItems.map((item) => (
              <Card key={item.label}>
                <CardContent className="px-4 py-3">
                  <p className={cn("text-2xl font-semibold tabular-nums", item.tone)}>
                    {item.value}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{item.label}</p>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Zero-row result */}
          {preview.totalRows === 0 && (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
                <Table2 size={28} className="text-muted-foreground" />
                <p className="text-sm font-medium">No catalog rows were found.</p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  The file parsed successfully but contained no data rows below the header.
                </p>
              </CardContent>
            </Card>
          )}

          {/* All-invalid result */}
          {preview.totalRows > 0 && preview.validRows === 0 && (
            <Card className="border-amber-500/30 bg-amber-500/5">
              <CardContent className="flex items-start gap-2 py-3">
                <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <p className="text-sm text-amber-700 dark:text-amber-400">
                  <strong>No rows are importable.</strong> Every row failed validation — review the
                  invalid rows below. No import has been performed.
                </p>
              </CardContent>
            </Card>
          )}

          {/* Filters + row table */}
          {preview.rows.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {filterTabs.map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setFilter(tab.key)}
                    className={cn(
                      "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                      filter === tab.key
                        ? "bg-foreground text-background"
                        : "bg-muted text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                    )}
                  >
                    {tab.label} ({tab.count})
                  </button>
                ))}
              </div>

              {visibleRows.length === 0 ? (
                <Card className="border-dashed">
                  <CardContent className="py-10 text-center">
                    <p className="text-sm text-muted-foreground">No rows in this category.</p>
                  </CardContent>
                </Card>
              ) : (
                <div className="rounded-md border overflow-x-auto">
                  <table className="w-full text-sm min-w-[860px]">
                    <thead>
                      <tr className="border-b bg-muted/50">
                        <th className="w-8 px-4 py-2.5" />
                        <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">Row</th>
                        <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">
                          Medicine
                        </th>
                        <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">
                          Manufacturer
                        </th>
                        <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">
                          Pack size
                        </th>
                        <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">
                          Selling price
                        </th>
                        <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">
                          Discount
                        </th>
                        <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">
                          Validation
                        </th>
                        <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">
                          Match
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleRows.map((row) => {
                        const isExpanded = expanded.has(row.rowNumber);
                        return (
                          <Fragment key={row.rowNumber}>
                            <tr
                              onClick={() => toggleExpand(row.rowNumber)}
                              className="border-b last:border-0 cursor-pointer hover:bg-muted/30"
                            >
                              <td className="px-4 py-2.5">
                                <ChevronRight
                                  size={14}
                                  className={cn(
                                    "text-muted-foreground transition-transform",
                                    isExpanded && "rotate-90",
                                  )}
                                />
                              </td>
                              <td className="px-4 py-2.5">
                                <span className="text-xs text-muted-foreground">#{row.rowNumber}</span>
                              </td>
                              <td className="px-4 py-2.5">
                                <span className="font-medium break-words">{clientName(row) ?? "—"}</span>
                                {clientSku(row) && (
                                  <span className="block text-xs text-muted-foreground">
                                    SKU: {clientSku(row)}
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 break-words">{clientManufacturer(row) ?? "—"}</td>
                              <td className="px-4 py-2.5">{row.normalized?.packSize ?? "—"}</td>
                              <td className="px-4 py-2.5">{fmtINR(row.normalized?.sellingPrice)}</td>
                              <td className="px-4 py-2.5">
                                {row.normalized?.discountPercent != null
                                  ? `${row.normalized.discountPercent}%`
                                  : "—"}
                              </td>
                              <td className="px-4 py-2.5">
                                {row.importable ? (
                                  <Badge variant="success">Valid</Badge>
                                ) : (
                                  <Badge variant="destructive">Invalid</Badge>
                                )}
                              </td>
                              <td className="px-4 py-2.5">
                                {row.importable && row.match ? (
                                  <Badge variant={matchBadgeVariant(row.match.status)}>
                                    {matchBadgeLabel(row.match.status)}
                                  </Badge>
                                ) : (
                                  <span className="text-xs text-muted-foreground">—</span>
                                )}
                              </td>
                            </tr>
                            {isExpanded && (
                              <tr key={`detail-${row.rowNumber}`} className="border-b last:border-0 bg-muted/20">
                                <td colSpan={9} className="px-4 py-3">
                                  <RowDetail row={row} />
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Success check at the very bottom once a preview exists */}
      {preview && preview.totalRows > 0 && (
        <p className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 size={14} />
          Preview generated for {preview.totalRows} row{preview.totalRows !== 1 ? "s" : ""}. No
          changes have been made.
        </p>
      )}
    </div>
  );
}