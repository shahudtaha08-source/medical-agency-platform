"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useParams } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Download,
  FileWarning,
  Loader2,
  Save,
  Send,
  Sparkles,
} from "lucide-react";
import {
  useConfirmLineMedicine,
  useReExtractStockReceipt,
  useStockReceipt,
  useSubmitStockReceipt,
  useUpdateStockReceipt,
} from "@/hooks/use-stock-receipts";
import { useAllSuppliers } from "@/hooks/use-suppliers";
import { useAuthStore } from "@/store/auth-store";
import {
  downloadStockReceiptDocument,
  stockReceiptDecisionError,
  stockReceiptListError,
  stockReceiptUpdateError,
} from "@/services/stock-receipts.service";
import { ReceiptDecisionPanel } from "@/components/stock-receipts/receipt-decision-panel";
import {
  draftFromItem,
  draftProblem,
  ReceiptLineEditor,
  type ReceiptLineDraft,
} from "@/components/stock-receipts/receipt-line-editor";
import {
  formatBytes,
  formatDate,
  formatMoney,
  isReviewEditable,
  matchLabel,
  matchVariant,
  statusLabel,
  statusVariant,
} from "@/components/stock-receipts/receipt-format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { LineMedicineSuggestion, ReceiptItemInput } from "@/types/stock-receipt";

/**
 * The supplier-bill review screen, shared by staff and admin.
 *
 * The rule that shapes this whole file: A REVIEWER MAY CHANGE THE REVIEWED
 * VALUES, AND MAY NEVER CHANGE WHAT THE MACHINE READ. Every line keeps its
 * `extracted*` fields untouched and shows them beside the reviewed value, so a
 * later reader can always see both the claim and the decision.
 *
 * Saving corrections and submitting for approval are separate actions on
 * purpose. The server's validation is the gate for submission, not the save, so
 * a reviewer can build up a receipt over several saves and only hand it over
 * once every line is genuinely correct.
 */

const AUDIT_LABELS: Record<string, string> = {
  DOCUMENT_UPLOADED: "Bill uploaded",
  EXTRACTION_STARTED: "Reading started",
  EXTRACTION_COMPLETED: "Reading finished",
  EXTRACTION_FAILED: "Reading failed",
  ITEM_CORRECTED: "Corrections saved",
  SUBMITTED_FOR_APPROVAL: "Sent to the owner",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  INVENTORY_POSTED: "Stock posted",
};

export function StockReceiptReview({ basePath }: { basePath: string }) {
  const router = useRouter();
  // Same pattern as the other detail screens: the id comes from the route.
  const params = useParams<{ id: string }>();
  const receiptId = Number(params?.id);
  const role = useAuthStore((s) => s.user?.role);
  const isOwner = role === "ADMIN";

  const {
    data: receipt,
    isLoading,
    isError,
    error,
  } = useStockReceipt(Number.isFinite(receiptId) && receiptId > 0 ? receiptId : null);
  const { data: suppliers } = useAllSuppliers();

  const [drafts, setDrafts] = useState<ReceiptLineDraft[]>([]);
  const [openLines, setOpenLines] = useState<Set<number>>(new Set());
  const [expandedMeta, setExpandedMeta] = useState(false);
  const [expandedAudit, setExpandedAudit] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [header, setHeader] = useState({
    supplierId: "" as string,
    supplierName: "",
    supplierGstin: "",
    invoiceNumber: "",
    invoiceDate: "",
    grandTotal: "",
  });

  // Seed the drafts once per server payload. Re-seeding on every refetch is
  // deliberate: after a save the server is the source of truth again, so the
  // form can never drift away from what was actually stored.
  useEffect(() => {
    if (!receipt) return;
    setDrafts(
      receipt.items.map((item) =>
        draftFromItem(
          item,
          item.medicineId == null
            ? null
            : {
                medicineId: item.medicineId,
                name: item.productName ?? `Master Medicine #${item.medicineId}`,
                manufacturerName: "",
              },
        ),
      ),
    );
    setHeader({
      supplierId: receipt.supplierId == null ? "" : String(receipt.supplierId),
      supplierName: receipt.supplierName ?? "",
      supplierGstin: receipt.supplierGstin ?? "",
      invoiceNumber: receipt.invoiceNumber ?? "",
      invoiceDate: receipt.invoiceDate ? receipt.invoiceDate.slice(0, 10) : "",
      grandTotal: receipt.grandTotal ?? "",
    });
  }, [receipt]);

  const update = useUpdateStockReceipt(receiptId);
  const submit = useSubmitStockReceipt(receiptId);
  const reExtract = useReExtractStockReceipt(receiptId);
  const confirmMedicine = useConfirmLineMedicine(receiptId);

  const editable = receipt ? isReviewEditable(receipt.status) : false;
  const busy = update.isPending || submit.isPending || reExtract.isPending;

  /** Local problems for lines the server has not re-validated yet. */
  const localProblems = useMemo(() => {
    const map = new Map<number, string>();
    for (const draft of drafts) {
      const problem = draftProblem(draft);
      if (problem) map.set(draft.lineNumber, problem);
    }
    return map;
  }, [drafts]);

  const blockingLocal = localProblems.size;

  function patchLine(lineNumber: number, patch: Partial<ReceiptLineDraft>) {
    setDrafts((prev) =>
      prev.map((d) => (d.lineNumber === lineNumber ? { ...d, ...patch } : d)),
    );
  }

  function toItemInput(draft: ReceiptLineDraft): ReceiptItemInput {
    const input: ReceiptItemInput = { lineNumber: draft.lineNumber };
    if (draft.medicineId != null) input.medicineId = draft.medicineId;
    if (draft.productName.trim()) input.productName = draft.productName.trim();
    if (draft.quantity.trim()) input.quantity = Number(draft.quantity);
    if (draft.freeQuantity.trim()) input.freeQuantity = Number(draft.freeQuantity);
    if (draft.batchNumber.trim()) input.batchNumber = draft.batchNumber.trim();
    if (draft.mfgDate.trim()) input.mfgDate = draft.mfgDate.trim();
    if (draft.expiryDate.trim()) input.expiryDate = draft.expiryDate.trim();
    if (draft.mrp.trim()) input.mrp = Number(draft.mrp);
    if (draft.purchaseRate.trim()) input.purchaseRate = Number(draft.purchaseRate);
    if (draft.sellingPrice.trim()) input.sellingPrice = Number(draft.sellingPrice);
    if (draft.discountPercent.trim()) input.discountPercent = Number(draft.discountPercent);
    if (draft.taxRate.trim()) input.taxRate = Number(draft.taxRate);
    if (draft.lineTotal.trim()) input.lineTotal = Number(draft.lineTotal);
    return input;
  }

  function buildInput() {
    return {
      ...(header.supplierId ? { supplierId: Number(header.supplierId) } : {}),
      supplierName: header.supplierName.trim() || undefined,
      supplierGstin: header.supplierGstin.trim().toUpperCase() || undefined,
      invoiceNumber: header.invoiceNumber.trim() || undefined,
      invoiceDate: header.invoiceDate || undefined,
      grandTotal: header.grandTotal.trim() ? Number(header.grandTotal) : undefined,
      items: drafts.map(toItemInput),
    };
  }

  function handleSave() {
    setActionError(null);
    update.mutate(buildInput(), {
      onSuccess: () => setActionError(null),
      onError: (err) => setActionError(stockReceiptUpdateError(err)),
    });
  }

  function handleSubmit() {
    setActionError(null);
    // The server validates the STORED receipt, so an unsaved edit would be
    // checked in its old form and then rejected for reasons the reviewer can
    // no longer see. Save first, then submit.
    if (blockingLocal > 0) {
      setActionError(
        `${blockingLocal} line${blockingLocal === 1 ? "" : "s"} still need${blockingLocal === 1 ? "s" : ""} attention on screen. Fix the highlighted lines before saving.`,
      );
      return;
    }
    const saveThenSubmit = () => submit.mutate(undefined, {
      onSuccess: () => setActionError(null),
      onError: (err) => setActionError(stockReceiptDecisionError(err)),
    });
    if (update.isPending) return;
    update.mutate(buildInput(), { onSuccess: saveThenSubmit, onError: (err) => setActionError(stockReceiptUpdateError(err)) });
  }

  function handleConfirmMedicine(itemId: number, medicineId: number) {
    setActionError(null);
    confirmMedicine.mutate(
      { itemId, medicineId },
      { onError: (err) => setActionError(stockReceiptUpdateError(err)) },
    );
  }

  function handleReExtract() {
    setActionError(null);
    reExtract.mutate(undefined, {
      onSuccess: () => {
        setOpenLines(new Set());
        setActionError(null);
      },
      onError: (err) => setActionError(stockReceiptUpdateError(err)),
    });
  }

  if (isLoading) {
    return <p className="text-sm text-muted-foreground">Loading the bill…</p>;
  }

  if (!Number.isFinite(receiptId) || receiptId <= 0) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-destructive">That is not a valid bill link.</p>
        <Button variant="outline" size="sm" onClick={() => router.push(basePath)}>
          <ArrowLeft size={14} /> Back to the list
        </Button>
      </div>
    );
  }

  if (isError || !receipt) {
    return (
      <div className="space-y-4">
        <p className="flex items-center gap-2 text-sm text-destructive">
          <AlertTriangle size={14} /> {stockReceiptListError(error)}
        </p>
        <Button variant="outline" size="sm" onClick={() => router.push(basePath)}>
          <ArrowLeft size={14} /> Back to the list
        </Button>
      </div>
    );
  }

  const validation = receipt.validation;

  return (
    <div className="space-y-6">
      {/* ---- Header ---- */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Button variant="ghost" size="sm" className="-ml-2 mb-1" onClick={() => router.push(basePath)}>
            <ArrowLeft size={14} /> All bills
          </Button>
          <h1 className="font-display text-2xl font-semibold tracking-tight flex items-center gap-3">
            {receipt.receiptNumber}
            <Badge variant={statusVariant(receipt.status)}>{statusLabel(receipt.status)}</Badge>
          </h1>
          <p className="text-sm text-muted-foreground">
            {receipt.document
              ? `${receipt.document.originalName} · ${formatBytes(receipt.document.sizeBytes)}`
              : "Entered by hand — no document on file"}
            {" · "}
            uploaded by {receipt.uploadedByEmail ?? "unknown"}
          </p>
        </div>
        {receipt.document && (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              downloadStockReceiptDocument(receipt.id, receipt.document?.originalName ?? "bill")
            }
          >
            <Download size={14} /> Original bill
          </Button>
        )}
      </div>

      {/* The two states a reviewer must never miss. */}
      {receipt.status === "FAILED" && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <p className="flex items-center gap-2 font-medium text-destructive">
            <FileWarning size={15} /> This bill could not be read
          </p>
          <p className="mt-1 text-muted-foreground">
            {receipt.extractionError ??
              "The configured reader returned no usable text."}{" "}
            You can read it again, or type the bill in on the lines below. Nothing has been added to
            stock.
          </p>
        </div>
      )}

      {receipt.documentIntegrity === false && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-900 dark:bg-amber-950/40">
          <p className="flex items-center gap-2 font-medium text-amber-800 dark:text-amber-400">
            <AlertTriangle size={15} /> The stored file no longer matches its checksum
          </p>
          <p className="mt-1 text-amber-800/90 dark:text-amber-300/90">
            The bytes on disk are not the bytes that were uploaded. Treat the extracted values as
            unverified and check them against the supplier's copy.
          </p>
        </div>
      )}

      {receipt.status === "PENDING_APPROVAL" && (
        <p className="rounded-md border bg-muted/40 px-3 py-2.5 text-sm">
          {isOwner
            ? "This bill is waiting on you. Approving posts the stock; nothing is posted until you do."
            : "This bill is with the owner. It can no longer be edited."}
        </p>
      )}

      {actionError && (
        <p className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm text-destructive">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          {actionError}
        </p>
      )}

      {/* ---- Bill details ---- */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Bill details</CardTitle>
          <CardDescription>
            {editable
              ? "Correct anything the reader got wrong, then save."
              : "These are locked at the current status."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="sr-supplier">Supplier</Label>
            {suppliers?.length ? (
              <select
                id="sr-supplier"
                value={header.supplierId}
                disabled={!editable}
                onChange={(e) => setHeader((h) => ({ ...h, supplierId: e.target.value }))}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-50"
              >
                <option value="">Not chosen</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.gstin ? ` · ${s.gstin}` : ""}
                  </option>
                ))}
              </select>
            ) : (
              <Input
                id="sr-supplier"
                value={header.supplierName}
                disabled={!editable}
                placeholder="Supplier name"
                onChange={(e) => setHeader((h) => ({ ...h, supplierName: e.target.value }))}
              />
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor="sr-supplier-name">Supplier name on the bill</Label>
            <Input
              id="sr-supplier-name"
              value={header.supplierName}
              disabled={!editable}
              onChange={(e) => setHeader((h) => ({ ...h, supplierName: e.target.value }))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sr-gstin">Supplier GSTIN</Label>
            <Input
              id="sr-gstin"
              value={header.supplierGstin}
              disabled={!editable}
              placeholder="22AAAAA0000A1Z5"
              className="uppercase"
              onChange={(e) => setHeader((h) => ({ ...h, supplierGstin: e.target.value }))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sr-invoice">Invoice number</Label>
            <Input
              id="sr-invoice"
              value={header.invoiceNumber}
              disabled={!editable}
              onChange={(e) => setHeader((h) => ({ ...h, invoiceNumber: e.target.value }))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sr-invoice-date">Invoice date</Label>
            <Input
              id="sr-invoice-date"
              type="date"
              value={header.invoiceDate}
              disabled={!editable}
              onChange={(e) => setHeader((h) => ({ ...h, invoiceDate: e.target.value }))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sr-total">Bill total</Label>
            <Input
              id="sr-total"
              type="number"
              inputMode="decimal"
              step="0.01"
              value={header.grandTotal}
              disabled={!editable}
              onChange={(e) => setHeader((h) => ({ ...h, grandTotal: e.target.value }))}
            />
          </div>
        </CardContent>
      </Card>

      {/* ---- Lines ---- */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base">Lines</CardTitle>
              <CardDescription>
                Open a line to see what was read from the bill and to correct it. The reading is
                never overwritten.
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              {editable && receipt.document && receipt.status !== "REJECTED" && (
                <Button variant="outline" size="sm" onClick={handleReExtract} disabled={busy}>
                  <Sparkles size={14} />
                  {reExtract.isPending ? "Reading again…" : "Read the bill again"}
                </Button>
              )}
              {editable && (
                <Button variant="outline" size="sm" onClick={handleSave} disabled={busy || drafts.length === 0}>
                  {update.isPending ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                  Save corrections
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {receipt.items.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">
              No lines were read from this bill. Enter them by hand, or read the document again.
            </p>
          ) : (
            <div className="divide-y">
              {receipt.items.map((item) => {
                const draft = drafts.find((d) => d.lineNumber === item.lineNumber);
                if (!draft) return null;
                const open = openLines.has(item.lineNumber);
                const issues = validation.issues.filter((i) => i.lineNumber === item.lineNumber);
                const local = localProblems.get(item.lineNumber);

                return (
                  <div key={item.id}>
                    <button
                      type="button"
                      onClick={() =>
                        setOpenLines((prev) => {
                          const next = new Set(prev);
                          if (next.has(item.lineNumber)) next.delete(item.lineNumber);
                          else next.add(item.lineNumber);
                          return next;
                        })
                      }
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-muted/40"
                    >
                      <span className="w-6 shrink-0 tabular-nums text-muted-foreground">
                        {item.lineNumber}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">
                          {draft.productName || item.extractedProductName || "Unnamed line"}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {draft.quantity || "?"} × {formatMoney(draft.purchaseRate || null)}
                          {draft.batchNumber ? ` · batch ${draft.batchNumber}` : ""}
                          {draft.expiryDate ? ` · exp ${formatDate(draft.expiryDate)}` : ""}
                        </span>
                      </span>
                      <Badge variant={matchVariant(item.matchStatus)}>
                        {draft.medicineId == null ? "No medicine" : matchLabel(item.matchStatus)}
                      </Badge>
                      {local ? (
                        <Badge variant="destructive">Needs a fix</Badge>
                      ) : issues.some((i) => i.severity === "ERROR") ? (
                        <Badge variant="destructive">Error</Badge>
                      ) : null}
                      {open ? (
                        <ChevronUp size={15} className="shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronDown size={15} className="shrink-0 text-muted-foreground" />
                      )}
                    </button>

                    {open && (
                      <div className="border-t bg-muted/20 px-4 py-4">
                        {local && (
                          <p className="mb-3 flex items-center gap-2 text-xs text-destructive">
                            <AlertTriangle size={13} /> {local}
                          </p>
                        )}
                        <ReceiptLineEditor
                          item={item}
                          draft={draft}
                          disabled={!editable || busy}
                          issues={issues}
                          confirmingMedicine={confirmMedicine.isPending}
                          onChange={(patch) => patchLine(item.lineNumber, patch)}
                          onConfirmMedicine={(medicineId) => handleConfirmMedicine(item.id, medicineId)}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ---- Validation ---- */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base">Checks</CardTitle>
              <CardDescription>
                Errors must be fixed before the owner can be asked to approve. Warnings are the
                owner&apos;s call.
              </CardDescription>
            </div>
            {editable && receipt.status !== "REJECTED" && (
              <Button onClick={handleSubmit} disabled={busy || validation.errorCount > 0}>
                {submit.isPending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                {submit.isPending ? "Sending…" : "Send to the owner"}
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2 text-sm">
            <Badge variant={validation.errorCount > 0 ? "destructive" : "success"}>
              {validation.errorCount} error{validation.errorCount === 1 ? "" : "s"}
            </Badge>
            <Badge variant={validation.warningCount > 0 ? "warning" : "secondary"}>
              {validation.warningCount} warning{validation.warningCount === 1 ? "" : "s"}
            </Badge>
            {!validation.canSubmit && validation.errorCount === 0 && (
              <span className="self-center text-xs text-muted-foreground">
                The bill is not in a state that can be sent for approval yet.
              </span>
            )}
          </div>
          {validation.issues.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing outstanding against the saved receipt.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {validation.issues.map((issue, i) => (
                <li
                  key={`${issue.code}-${i}`}
                  className={
                    issue.severity === "ERROR"
                      ? "flex items-start gap-2 text-sm text-destructive"
                      : "flex items-start gap-2 text-sm text-amber-700 dark:text-amber-400"
                  }
                >
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                  {issue.lineNumber == null ? issue.message : `Line ${issue.lineNumber}: ${issue.message}`}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* ---- Owner decision ---- */}
      {isOwner && <ReceiptDecisionPanel receipt={receipt} />}

      {/* ---- Reading + history ---- */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base">Reading and history</CardTitle>
              <CardDescription>
                Read with {receipt.extraction.provider ?? "no provider"}
                {receipt.extraction.confidence
                  ? ` at ${Math.round(Number(receipt.extraction.confidence) * 100)}% confidence`
                  : ""}
                .
              </CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setExpandedMeta((v) => !v)}>
              {expandedMeta ? "Hide" : "Show"}
              {expandedMeta ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </Button>
          </div>
        </CardHeader>
        {expandedMeta && (
          <CardContent className="space-y-4 text-sm">
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Financial year</dt>
                <dd className="tabular-nums">{receipt.financialYear}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Document</dt>
                <dd>{receipt.document?.mimeType ?? "—"}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Checksum</dt>
                <dd className="font-mono text-xs">
                  {receipt.document?.checksumSha256
                    ? `${receipt.document.checksumSha256.slice(0, 12)}…`
                    : "—"}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">File matches checksum</dt>
                <dd>
                  {receipt.documentIntegrity == null
                    ? "—"
                    : receipt.documentIntegrity
                      ? "Yes"
                      : "No"}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Subtotal</dt>
                <dd className="tabular-nums">{formatMoney(receipt.subtotal)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Tax</dt>
                <dd className="tabular-nums">{formatMoney(receipt.taxTotal)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Total</dt>
                <dd className="tabular-nums font-medium">{formatMoney(receipt.grandTotal)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Reviewed by</dt>
                <dd>{receipt.reviewedByEmail ?? "—"}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Sent to owner</dt>
                <dd>{formatDate(receipt.submittedAt)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Decided by</dt>
                <dd>
                  {receipt.decidedByEmail ?? "—"}
                  {receipt.decidedAt ? ` · ${formatDate(receipt.decidedAt)}` : ""}
                </dd>
              </div>
            </dl>

            <div>
              <button
                type="button"
                onClick={() => setExpandedAudit((v) => !v)}
                className="text-sm font-medium underline underline-offset-4"
              >
                {expandedAudit ? "Hide" : "Show"} the full audit trail ({receipt.auditLog.length})
              </button>
              {expandedAudit && (
                <ol className="mt-3 space-y-2 border-l pl-4">
                  {receipt.auditLog.map((entry) => (
                    <li key={entry.id} className="text-sm">
                      <span className="font-medium">{AUDIT_LABELS[entry.action] ?? entry.action}</span>
                      <span className="text-muted-foreground">
                        {" · "}
                        {entry.actorEmail ?? "system"} · {formatDate(entry.createdAt)}
                      </span>
                      {entry.note && <p className="text-xs text-muted-foreground">{entry.note}</p>}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </CardContent>
        )}
      </Card>

      <p className="text-xs text-muted-foreground">
        Need to add or remove a whole line? Raise it with the owner — the review screen only
        corrects what is already on the bill. Back to{" "}
        <Link href={basePath} className="underline underline-offset-4">
          all bills
        </Link>
        .
      </p>
    </div>
  );
}
