"use client";

import { Fragment, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  useCatalogImportConfirm,
  useCatalogImportPreview,
} from "@/hooks/use-catalog-import";
import {
  CATALOG_IMPORT_MAX_BYTES,
  catalogImportConfirmError,
  catalogImportPreviewError,
} from "@/services/catalog-import.service";
import { cn } from "@/lib/utils";
import type {
  CatalogImportConfirmRow,
  CatalogImportConfirmResult,
  CatalogImportPreview,
  CatalogMatchStatus,
  CatalogPreviewRow,
} from "@/types/catalog-import";
import { MasterMedicineSelect } from "./master-medicine-select";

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

/** INR formatter for the backend's fixed 2-decimal `finalPrice` strings. */
const fmtPrice = (value: string | null | undefined) =>
  value == null || Number.isNaN(Number(value))
    ? "—"
    : "₹" + Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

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

// ============================================================================
// Human review draft model
// ----------------------------------------------------------------------------
// Every IMPORTABLE row is reviewed by a staff/admin user before confirmation.
// Each row carries a mutable draft (per sourceRowNumber) initialized from the
// server preview. AMBIGUOUS rows start with no medicine selected (the user
// must pick one candidate); UNMATCHED rows start with none (the user searches
// the real Master Catalog); MATCHED rows keep the server's medicineId. INVALID
// rows are never editable and never sent to confirm.
// ============================================================================

interface CatalogImportDraft {
  /** Null = the reviewer has not decided which Master Medicine to import. */
  medicineId: number | null;
  /** Identity captured when the medicine came from a Master Catalog search. */
  pickedMedicine: { name: string; manufacturerName: string; packSizeRaw: string } | null;
  /** Raw selling price input ("" = empty). */
  sellingPrice: string;
  /** Raw discount percent input ("" = none). */
  discountPercent: string;
  isActive: boolean;
}

/** Default draft for a row — the server preview is the starting point. */
function defaultDraftFor(row: CatalogPreviewRow): CatalogImportDraft {
  return {
    medicineId: row.match?.status === "MATCHED" ? row.match?.medicineId ?? null : null,
    pickedMedicine: null,
    sellingPrice: row.normalized.sellingPrice != null ? String(row.normalized.sellingPrice) : "",
    discountPercent:
      row.normalized.discountPercent != null ? String(row.normalized.discountPercent) : "",
    isActive: row.normalized.isActive,
  };
}

/** Human-readable master-medicine identity for a resolved draft (or null). */
function medicineDisplayFor(
  row: CatalogPreviewRow,
  draft: CatalogImportDraft,
): { name: string; manufacturerName: string; packSizeRaw: string } | null {
  const { medicineId } = draft;
  if (medicineId == null) return null;
  if (row.match?.status === "MATCHED" && medicineId === row.match.medicineId) {
    return {
      name: row.match.medicineName ?? "",
      manufacturerName: row.match.manufacturerName ?? "",
      packSizeRaw: row.match.packSizeRaw ?? "",
    };
  }
  if (row.match?.status === "AMBIGUOUS") {
    const candidate = row.match.candidates.find((c) => c.medicineId === medicineId);
    if (candidate) {
      return {
        name: candidate.name,
        manufacturerName: candidate.manufacturerName,
        packSizeRaw: candidate.packSizeRaw,
      };
    }
  }
  if (draft.pickedMedicine) return draft.pickedMedicine;
  return null;
}

/**
 * Client-side review gate for ONE row. INVALID rows are skipped entirely
 * (return null → excluded from confirm). A non-null message blocks confirm.
 */
function rowProblem(row: CatalogPreviewRow, draft: CatalogImportDraft): string | null {
  const price = Number(draft.sellingPrice);
  if (draft.medicineId == null) return "Select a master medicine for this row.";
  if (draft.sellingPrice.trim() === "" || Number.isNaN(price)) {
    return "Selling price is required and must be a number.";
  }
  if (price < 0) return "Selling price must be greater than or equal to 0.";
  const discount = draft.discountPercent === "" ? null : Number(draft.discountPercent);
  if (discount !== null && (Number.isNaN(discount) || discount < 0 || discount > 100)) {
    return "Discount must be empty or between 0 and 100.";
  }
  return null;
}

// ============================================================================
// Shared per-row editor blocks
// ============================================================================

function validationIssues({ row }: { row: CatalogPreviewRow }) {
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

/** Shop pricing fields shared by every importable row (status-agnostic). */
function ShopPriceFields({
  row,
  draft,
  onDraftChange,
}: {
  row: CatalogPreviewRow;
  draft: CatalogImportDraft;
  onDraftChange: (patch: Partial<CatalogImportDraft>) => void;
}) {
  const price = Number(draft.sellingPrice);
  const discount = draft.discountPercent === "" ? null : Number(draft.discountPercent);
  const idPrefix = `ci-row-${row.rowNumber}`;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-price`}>Selling price (₹)</Label>
        <Input
          id={`${idPrefix}-price`}
          type="number"
          min={0}
          step="0.01"
          value={draft.sellingPrice}
          onChange={(e) => onDraftChange({ sellingPrice: e.target.value })}
          placeholder="Required"
        />
        {draft.sellingPrice !== "" && (Number.isNaN(price) || price < 0) && (
          <p className="text-xs text-destructive">Price must be a number ≥ 0.</p>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-discount`}>Discount percent (0–100)</Label>
        <Input
          id={`${idPrefix}-discount`}
          type="number"
          min={0}
          max={100}
          step="0.01"
          value={draft.discountPercent}
          onChange={(e) => onDraftChange({ discountPercent: e.target.value })}
          placeholder="Leave empty for no discount"
        />
        {discount !== null && (Number.isNaN(discount) || discount < 0 || discount > 100) && (
          <p className="text-xs text-destructive">Discount must be between 0 and 100.</p>
        )}
      </div>
      <div className="space-y-1.5 flex flex-col justify-end">
        <div className="flex items-center gap-2">
          <input
            id={`${idPrefix}-active`}
            type="checkbox"
            checked={draft.isActive}
            onChange={(e) => onDraftChange({ isActive: e.target.checked })}
            className="h-4 w-4 accent-emerald-600"
          />
          <Label htmlFor={`${idPrefix}-active`} className="font-normal">
            Active — visible in the customer catalog
          </Label>
        </div>
        <p className="text-xs text-muted-foreground">
          Final price is computed by the backend. Master MRP is never used for customer pricing.
        </p>
      </div>
    </div>
  );
}

/**
 * Expanded review editor for one preview row. INVALID rows are read-only;
 * importable rows get a status-specific medicine assignment plus editable
 * shop fields.
 */
function RowReviewEditor({
  row,
  draft,
  onDraftChange,
}: {
  row: CatalogPreviewRow;
  draft: CatalogImportDraft;
  onDraftChange: (patch: Partial<CatalogImportDraft>) => void;
}) {
  if (!row.importable) {
    return validationIssues({ row });
  }

  const status = row.match?.status ?? "UNMATCHED";
  const display = medicineDisplayFor(row, draft);
  const problem = rowProblem(row, draft);

  return (
    <div className="space-y-4">
      {/* Master medicine assignment */}
      <div className="space-y-2">
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Master medicine
        </p>

        {status === "MATCHED" && (
          <div className="rounded-md border px-3 py-2.5 bg-background">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-medium break-words">{display?.name ?? "—"}</div>
                <div className="text-xs text-muted-foreground break-words">
                  {display?.manufacturerName} · {display?.packSizeRaw}
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  Master #{row.match?.medicineId ?? "—"} — auto-matched, no selection required.
                </div>
              </div>
              <Badge variant="success">Matched</Badge>
            </div>
            {row.match?.reason && (
              <p className="mt-1.5 text-xs text-muted-foreground">{row.match.reason}</p>
            )}
          </div>
        )}

        {status === "AMBIGUOUS" && (
          <div className="space-y-2">
            <div className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
              Multiple master medicines match this row. Select exactly one candidate — no match
              has been auto-selected.
            </div>
            <ul className="space-y-1.5">
              {row.match?.candidates.map((candidate) => {
                const selected = draft.medicineId === candidate.medicineId;
                return (
                  <li key={candidate.medicineId}>
                    <button
                      type="button"
                      onClick={() => onDraftChange({ medicineId: candidate.medicineId })}
                      className={cn(
                        "w-full text-left rounded-md border px-3 py-2 flex items-start gap-2 transition-colors",
                        selected
                          ? "border-emerald-500/60 bg-emerald-500/5"
                          : "border bg-background hover:bg-accent",
                      )}
                    >
                      <span
                        className={cn(
                          "mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
                          selected
                            ? "border-emerald-600 bg-emerald-600 text-white"
                            : "border-muted-foreground/40",
                        )}
                      >
                        {selected && <Check size={11} />}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-medium break-words">
                          {candidate.name}
                        </span>
                        <span className="block text-xs text-muted-foreground break-words">
                          {candidate.manufacturerName} · {candidate.packSizeRaw} · Master #
                          {candidate.medicineId}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="text-xs text-muted-foreground">
              Only the candidates returned by the server preview can be selected for this row.
            </p>
          </div>
        )}

        {status === "UNMATCHED" && (
          <div className="space-y-2">
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <AlertTriangle size={14} className="shrink-0" />
              No master medicine matched this row. Search the real Master Catalog below to assign
              one.
            </p>
            {row.match?.reason && <p className="text-xs text-muted-foreground">{row.match.reason}</p>}
            <MasterMedicineSelect
              value={
                draft.medicineId != null && draft.pickedMedicine
                  ? { id: draft.medicineId, ...draft.pickedMedicine }
                  : null
              }
              onChange={(selection) =>
                onDraftChange(
                  selection
                    ? {
                        medicineId: selection.id,
                        pickedMedicine: {
                          name: selection.name,
                          manufacturerName: selection.manufacturerName,
                          packSizeRaw: selection.packSizeRaw,
                        },
                      }
                    : { medicineId: null, pickedMedicine: null },
                )
              }
            />
          </div>
        )}
      </div>

      {/* Shop fields */}
      <div className="space-y-2">
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Shop settings
        </p>
        <ShopPriceFields row={row} draft={draft} onDraftChange={onDraftChange} />
      </div>

      {/* Row review status */}
      {problem ? (
        <p className="flex items-start gap-2 text-xs text-destructive">
          <AlertTriangle size={13} className="shrink-0 mt-0.5" />
          {problem}
        </p>
      ) : (
        <p className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 size={13} />
          Ready for import.
        </p>
      )}
    </div>
  );
}

/**
 * Shared Staff/Admin Catalog Import page.
 *
 * Upload a client catalog CSV → POST /api/catalog-import/preview → review and
 * resolve every importable row (MATCHED auto, AMBIGUOUS/UNMATCHED by human)
 * → POST /api/catalog-import/confirm. Confirmation is create-only and atomic:
 * existing Shop Catalog entries are never modified, and the server response
 * (including final prices) is authoritative.
 */
export function CatalogImportPreview() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<CatalogImportPreview | null>(null);
  const [filter, setFilter] = useState<RowFilter>("ALL");
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  const [drafts, setDrafts] = useState<Record<number, CatalogImportDraft>>({});
  const [confirmResult, setConfirmResult] = useState<CatalogImportConfirmResult | null>(null);

  const previewMutation = useCatalogImportPreview();
  const confirmMutation = useCatalogImportConfirm();
  const isPending = previewMutation.isPending;

  const isOversized = file !== null && file.size > CATALOG_IMPORT_MAX_BYTES;
  const canUpload = file !== null && !isOversized && !isPending;

  const draftFor = (row: CatalogPreviewRow): CatalogImportDraft =>
    drafts[row.rowNumber] ?? defaultDraftFor(row);

  const updateDraft = (row: CatalogPreviewRow, patch: Partial<CatalogImportDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [row.rowNumber]: { ...defaultDraftFor(row), ...prev[row.rowNumber], ...patch },
    }));
  };

  function resetReview() {
    setPreview(null);
    setExpanded(new Set());
    setFilter("ALL");
    setDrafts({});
    previewMutation.reset();
  }

  function handleSelect(next: File | null) {
    setFile(next);
    // A new file invalidates any previous review and confirmation result so
    // the screen always corresponds to the currently selected file.
    setConfirmResult(null);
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
        setDrafts({});
      },
    });
  }

  function handleConfirm() {
    if (!preview || confirmMutation.isPending) return;
    setConfirmResult(null);
    confirmMutation.mutate(confirmRows, {
      onSuccess: (result) => {
        setConfirmResult(result);
        // Only on SUCCESS is the preview/review cleared — a failed API call
        // must never look successful or wipe the user's review work.
        resetReview();
      },
    });
  }

  const { confirmRows, importableCount, readyCount, needsAttentionCount, unresolvedItems } =
    useMemo(() => {
      if (!preview) {
        return {
          confirmRows: [] as CatalogImportConfirmRow[],
          importableCount: 0,
          readyCount: 0,
          needsAttentionCount: 0,
          unresolvedItems: [] as { rowNumber: number; message: string }[],
        };
      }
      const rows: CatalogImportConfirmRow[] = [];
      const needsApproval: { rowNumber: number; message: string }[] = [];
      let importable = 0;
      for (const row of preview.rows) {
        if (!row.importable) continue;
        importable += 1;
        const draft = draftFor(row);
        const problem = rowProblem(row, draft);
        if (problem) {
          needsApproval.push({ rowNumber: row.rowNumber, message: problem });
          continue;
        }
        const price = Number(draft.sellingPrice);
        const discount = draft.discountPercent === "" ? null : Number(draft.discountPercent);
        rows.push({
          sourceRowNumber: row.rowNumber,
          medicineId: draft.medicineId as number,
          sellingPrice: price,
          discountPercent: discount,
          isActive: draft.isActive,
        });
      }
      return {
        confirmRows: rows,
        importableCount: importable,
        readyCount: rows.length,
        needsAttentionCount: importable - rows.length,
        unresolvedItems: needsApproval,
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [preview, drafts]);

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
        { label: "Ready to import", value: readyCount, tone: "text-emerald-700 dark:text-emerald-400" },
        {
          label: "Need review",
          value: needsAttentionCount,
          tone: needsAttentionCount > 0 ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground",
        },
      ]
    : [];

  const filterTabs: { key: RowFilter; label: string; count: number }[] = [
    { key: "ALL", label: "All", count: preview?.rows.length ?? 0 },
    { key: "MATCHED", label: "Matched", count: preview?.matchedRows ?? 0 },
    { key: "AMBIGUOUS", label: "Ambiguous", count: preview?.ambiguousRows ?? 0 },
    { key: "UNMATCHED", label: "Unmatched", count: preview?.unmatchedRows ?? 0 },
    { key: "INVALID", label: "Invalid", count: preview?.invalidRows ?? 0 },
  ];

  const canConfirm =
    preview !== null && needsAttentionCount === 0 && readyCount > 0 && !confirmMutation.isPending;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="font-display text-2xl font-semibold">Catalog Import</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Upload a client catalog CSV, review and resolve how each row maps to the master catalog,
          then confirm the import into the Shop Catalog.
        </p>
      </div>

      {/* Preview-only notice */}
      {!confirmResult && (
        <Card className="border-blue-500/30 bg-blue-500/5">
          <CardContent className="flex items-start gap-2 py-3">
            <Info size={16} className="shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" />
            <p className="text-sm text-blue-700 dark:text-blue-300">
              <strong>Preview only</strong> — no changes have been made yet. Nothing is imported
              until you confirm the reviewed rows below.
            </p>
          </CardContent>
        </Card>
      )}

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
                <p className="text-sm font-medium">
                  Upload a client catalog CSV to generate a preview.
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Only .csv files up to {MAX_LABEL} are accepted. The server parses, validates and
                  master-matches every row — nothing is saved until you confirm.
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
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isPending}
                  onClick={() => inputRef.current?.click()}
                >
                  Replace
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isPending}
                  onClick={handleRemoveFile}
                >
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

      {/* Preview error */}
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

      {/* Preview loading state */}
      {isPending && (
        <div className="space-y-2">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-10 rounded bg-muted animate-pulse" />
          ))}
        </div>
      )}

      {/* Success state — only after a confirmed import. */}
      {confirmResult && (
        <Card className="border-emerald-500/30 bg-emerald-500/5">
          <CardContent className="space-y-4 pt-6">
            <div className="flex items-start gap-2">
              <CheckCircle2 size={20} className="shrink-0 mt-0.5 text-emerald-600" />
              <div>
                <h2 className="font-display text-lg font-semibold text-emerald-700 dark:text-emerald-400">
                  Import confirmed
                </h2>
                <p className="text-sm text-muted-foreground">
                  {confirmResult.requestedRows} row
                  {confirmResult.requestedRows !== 1 ? "s" : ""} requested —{" "}
                  {confirmResult.createdRows} Shop Catalog entr
                  {confirmResult.createdRows !== 1 ? "ies" : "y"} created atomically. Existing
                  entries were not modified.
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  The Shop Catalog has been refreshed. Upload a new CSV to import more rows.
                </p>
              </div>
            </div>

            {confirmResult.created.length > 0 && (
              <div className="rounded-md border bg-background overflow-x-auto">
                <table className="w-full text-sm min-w-[720px]">
                  <thead>
                    <tr className="border-b bg-muted/50">
                      <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">Row</th>
                      <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">
                        Medicine
                      </th>
                      <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">
                        Shop entry
                      </th>
                      <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">
                        Selling price
                      </th>
                      <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">
                        Discount
                      </th>
                      <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">
                        Final price
                      </th>
                      <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">
                        Status
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {confirmResult.created.map((created) => (
                      <tr key={created.shopMedicineId} className="border-b last:border-0">
                        <td className="px-4 py-2.5 text-xs text-muted-foreground">
                          #{created.sourceRowNumber}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="font-medium break-words">{created.medicineName}</span>
                          <span className="block text-xs text-muted-foreground">
                            {created.manufacturerName}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-xs text-muted-foreground">
                          #{created.shopMedicineId}
                        </td>
                        <td className="px-4 py-2.5">{fmtPrice(created.sellingPrice)}</td>
                        <td className="px-4 py-2.5">
                          {created.discountPercent != null ? `${created.discountPercent}%` : "—"}
                        </td>
                        <td className="px-4 py-2.5 font-semibold">{fmtPrice(created.finalPrice)}</td>
                        <td className="px-4 py-2.5">
                          {created.isActive ? (
                            <Badge variant="success">Active</Badge>
                          ) : (
                            <Badge variant="secondary">Inactive</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Results */}
      {preview && (
        <div className="space-y-6">
          {/* Summary */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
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
                <AlertTriangle
                  size={16}
                  className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400"
                />
                <p className="text-sm text-amber-700 dark:text-amber-400">
                  <strong>No rows are importable.</strong> Every row failed validation — review the
                  invalid rows below. Nothing can be imported from this file.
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
                        <th className="px-4 py-2.5 text-left font-medium text-muted-foreground">
                          Row
                        </th>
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
                        const draft = draftFor(row);
                        const problem = row.importable ? rowProblem(row, draft) : null;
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
                                <span className="text-xs text-muted-foreground">
                                  #{row.rowNumber}
                                </span>
                              </td>
                              <td className="px-4 py-2.5">
                                <span className="font-medium break-words">
                                  {clientName(row) ?? "—"}
                                </span>
                                {clientSku(row) && (
                                  <span className="block text-xs text-muted-foreground">
                                    SKU: {clientSku(row)}
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 break-words">
                                {clientManufacturer(row) ?? "—"}
                              </td>
                              <td className="px-4 py-2.5">{row.normalized?.packSize ?? "—"}</td>
                              <td className="px-4 py-2.5">
                                {draft.sellingPrice === "" ? "—" : fmtINR(Number(draft.sellingPrice))}
                              </td>
                              <td className="px-4 py-2.5">
                                {draft.discountPercent === "" ? "—" : `${draft.discountPercent}%`}
                              </td>
                              <td className="px-4 py-2.5">
                                {!row.importable ? (
                                  <Badge variant="destructive">Invalid</Badge>
                                ) : problem ? (
                                  <Badge variant="warning">Needs review</Badge>
                                ) : (
                                  <Badge variant="success">Valid</Badge>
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
                              <tr
                                key={`detail-${row.rowNumber}`}
                                className="border-b last:border-0 bg-muted/20"
                              >
                                <td colSpan={9} className="px-4 py-4">
                                  <RowReviewEditor
                                    row={row}
                                    draft={draft}
                                    onDraftChange={(patch) => updateDraft(row, patch)}
                                  />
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

          {/* Confirm section */}
          {preview.totalRows > 0 && (
            <Card className="border-emerald-500/20">
              <CardContent className="space-y-4 pt-6">
                <div>
                  <h2 className="font-display text-lg font-semibold">Confirm import</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    <strong>Confirming will create Shop Catalog entries. Existing Shop Catalog
                    entries are not modified.</strong> Master Medicine records are never created,
                    and the final customer price is computed by the backend.
                  </p>
                </div>

                {confirmMutation.isError && (
                  <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2.5 flex items-start gap-2">
                    <AlertTriangle size={15} className="shrink-0 mt-0.5 text-destructive" />
                    <div>
                      <p className="text-sm font-medium text-destructive">
                        The import could not be confirmed
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {catalogImportConfirmError(confirmMutation.error)} Your review below has
                        been preserved — fix the issue and try again.
                      </p>
                    </div>
                  </div>
                )}

                {confirmMutation.isPending && (
                  <p className="text-sm text-muted-foreground">
                    Confirming {readyCount} row{readyCount !== 1 ? "s" : ""}…
                  </p>
                )}

                {needsAttentionCount > 0 ? (
                  <div className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2.5">
                    <p className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-400">
                      <AlertTriangle size={15} className="shrink-0" />
                      <strong>
                        {needsAttentionCount} importable row
                        {needsAttentionCount !== 1 ? "s" : ""} still need review
                      </strong>{" "}
                      before the import can be confirmed. Ready: {readyCount}/{importableCount}.
                    </p>
                    <ul className="mt-1.5 space-y-0.5">
                      {unresolvedItems.slice(0, 8).map((item) => (
                        <li
                          key={item.rowNumber}
                          className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-400"
                        >
                          <span className="font-medium shrink-0">#{item.rowNumber}</span>
                          <span>{item.message}</span>
                        </li>
                      ))}
                    </ul>
                    {unresolvedItems.length > 8 && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        …and {unresolvedItems.length - 8} more row
                        {unresolvedItems.length - 8 !== 1 ? "s" : ""}.
                      </p>
                    )}
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      Invalid rows are never sent to the server. Confirmation stays blocked until
                      every importable row is resolved.
                    </p>
                  </div>
                ) : importableCount === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No rows in this file can be imported — there is nothing to confirm.
                  </p>
                ) : (
                  <p className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 size={15} />
                    All {importableCount} importable row
                    {importableCount !== 1 ? "s" : ""} are ready for import.
                  </p>
                )}

                <div className="flex items-center gap-3">
                  <Button onClick={handleConfirm} disabled={!canConfirm}>
                    {confirmMutation.isPending
                      ? "Confirming…"
                      : `Confirm import${readyCount > 0 ? ` (${readyCount})` : ""}`}
                  </Button>
                  {needsAttentionCount > 0 && (
                    <span className="text-xs text-muted-foreground">
                      Resolve the rows above to unlock confirmation.
                    </span>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Preview status at the very bottom once a preview exists */}
      {preview && preview.totalRows > 0 && (
        <p className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 size={14} />
          Preview generated for {preview.totalRows} row{preview.totalRows !== 1 ? "s" : ""}. No
          changes have been made until you confirm.
        </p>
      )}
    </div>
  );
}