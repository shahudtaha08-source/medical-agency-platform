"use client";

import { useState } from "react";
import { ArrowDownCircle, ArrowUpCircle, CheckCircle2, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAdjustStock, useStockIn, useStockOut } from "@/hooks/use-stock-movements";

type ActionMode = "in" | "out" | "adjust" | null;

interface StockMovementActionsProps {
  inventoryBatchId: number;
  currentQuantity: number;
}

/**
 * Stock movement controls — Stock In / Stock Out / Adjust.
 * Only rendered for STAFF and ADMIN (callers should conditionally render
 * this component based on role; the backend enforces 403 for CUSTOMER
 * regardless).
 *
 * Uses actual schema field names: notes (not reason), referenceNumber.
 * Sends: quantity / targetQuantity + notes + referenceNumber to the API.
 * Never sends quantityBefore / quantityAfter — those are computed server-side.
 */
export function StockMovementActions({ inventoryBatchId, currentQuantity }: StockMovementActionsProps) {
  const [mode, setMode] = useState<ActionMode>(null);
  const [quantity, setQuantity] = useState("");
  const [notes, setNotes] = useState("");
  const [referenceNumber, setReferenceNumber] = useState("");
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const stockIn = useStockIn(inventoryBatchId);
  const stockOut = useStockOut(inventoryBatchId);
  const adjust = useAdjustStock(inventoryBatchId);

  const activeMutation =
    mode === "in" ? stockIn : mode === "out" ? stockOut : mode === "adjust" ? adjust : null;

  const parsedQty = Number(quantity);
  const isValidQty =
    quantity !== "" &&
    Number.isInteger(parsedQty) &&
    (mode === "adjust" ? parsedQty >= 0 : parsedQty > 0);

  // Client-side preview of resulting quantity (informational only — server is authoritative)
  const preview =
    mode === "in" && isValidQty
      ? currentQuantity + parsedQty
      : mode === "out" && isValidQty
        ? currentQuantity - parsedQty
        : mode === "adjust" && isValidQty
          ? parsedQty
          : null;

  const willGoNegative = mode === "out" && isValidQty && parsedQty > currentQuantity;

  const reset = () => {
    setMode(null);
    setQuantity("");
    setNotes("");
    setReferenceNumber("");
    setSuccessMessage(null);
  };

  const openMode = (m: ActionMode) => {
    // Toggle: clicking same button again closes the panel
    setMode((prev) => (prev === m ? null : m));
    setQuantity("");
    setNotes("");
    setReferenceNumber("");
    setSuccessMessage(null);
    stockIn.reset();
    stockOut.reset();
    adjust.reset();
  };

  const submit = () => {
    if (!isValidQty) return;
    const common = {
      notes: notes.trim() || undefined,
      referenceNumber: referenceNumber.trim() || undefined,
    };

    if (mode === "in") {
      stockIn.mutate(
        { quantity: parsedQty, ...common },
        {
          onSuccess: () => {
            setSuccessMessage(`Stock-in of ${parsedQty} recorded successfully.`);
            setQuantity("");
            setNotes("");
            setReferenceNumber("");
          },
        },
      );
    } else if (mode === "out") {
      stockOut.mutate(
        { quantity: parsedQty, ...common },
        {
          onSuccess: () => {
            setSuccessMessage(`Stock-out of ${parsedQty} recorded successfully.`);
            setQuantity("");
            setNotes("");
            setReferenceNumber("");
          },
        },
      );
    } else if (mode === "adjust") {
      adjust.mutate(
        { targetQuantity: parsedQty, ...common },
        {
          onSuccess: () => {
            setSuccessMessage(`Stock adjusted to ${parsedQty} successfully.`);
            setQuantity("");
            setNotes("");
            setReferenceNumber("");
          },
        },
      );
    }
  };

  /** Extract a human-readable error message from axios error */
  function getErrorMessage(err: unknown): string {
    const axiosErr = err as { response?: { data?: { message?: string | string[] } } };
    const msg = axiosErr?.response?.data?.message;
    if (Array.isArray(msg)) return msg.join(", ");
    if (typeof msg === "string") return msg;
    return "Something went wrong. Please try again.";
  }

  return (
    <div className="space-y-3">
      {/* Header row: current qty + action buttons */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm text-muted-foreground">
          Current stock:{" "}
          <span className="font-semibold text-foreground">{currentQuantity} units</span>
        </div>
        <div className="flex gap-1.5 flex-wrap">
          <Button
            variant={mode === "in" ? "default" : "outline"}
            size="sm"
            onClick={() => openMode("in")}
            className="gap-1"
          >
            <ArrowUpCircle size={14} /> Stock In
          </Button>
          <Button
            variant={mode === "out" ? "default" : "outline"}
            size="sm"
            onClick={() => openMode("out")}
            className="gap-1"
          >
            <ArrowDownCircle size={14} /> Stock Out
          </Button>
          <Button
            variant={mode === "adjust" ? "default" : "outline"}
            size="sm"
            onClick={() => openMode("adjust")}
            className="gap-1"
          >
            <SlidersHorizontal size={14} /> Adjust
          </Button>
        </div>
      </div>

      {/* Success banner */}
      {successMessage && mode && (
        <div className="flex items-center gap-2 rounded-md bg-emerald-50 dark:bg-emerald-950 border border-emerald-200 dark:border-emerald-800 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 size={14} />
          {successMessage}
          <button onClick={reset} className="ml-auto text-emerald-600 hover:underline text-xs">
            Close
          </button>
        </div>
      )}

      {/* Form panel */}
      {mode && !successMessage && (
        <div className="rounded-md border p-4 space-y-3">
          {/* Mode label */}
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
            {mode === "in" ? "Add Stock (Inward)" : mode === "out" ? "Remove Stock (Outward)" : "Adjust to Absolute Quantity"}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Quantity / target field */}
            <div className="space-y-1.5">
              <Label htmlFor={`qty-${inventoryBatchId}`}>
                {mode === "adjust" ? "Target quantity (final stock)" : "Quantity"}
              </Label>
              <Input
                id={`qty-${inventoryBatchId}`}
                type="number"
                min={mode === "adjust" ? 0 : 1}
                step={1}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder={mode === "adjust" ? "e.g. 80" : "e.g. 50"}
              />
              {mode === "adjust" && (
                <p className="text-[11px] text-muted-foreground">
                  This is the final absolute quantity — delta is calculated server-side.
                </p>
              )}
            </div>

            {/* Notes field */}
            <div className="space-y-1.5">
              <Label htmlFor={`notes-${inventoryBatchId}`}>Notes (optional)</Label>
              <Input
                id={`notes-${inventoryBatchId}`}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={
                  mode === "in"
                    ? "e.g. New shipment from supplier"
                    : mode === "out"
                      ? "e.g. Dispensed to patient"
                      : "e.g. Physical count reconciliation"
                }
                maxLength={500}
              />
            </div>
          </div>

          {/* Reference number field */}
          <div className="space-y-1.5">
            <Label htmlFor={`ref-${inventoryBatchId}`}>Reference number (optional)</Label>
            <Input
              id={`ref-${inventoryBatchId}`}
              value={referenceNumber}
              onChange={(e) => setReferenceNumber(e.target.value)}
              placeholder={mode === "in" ? "e.g. PO-2024-001" : mode === "out" ? "e.g. RX-2024-001" : "e.g. SC-2024-001"}
              maxLength={100}
            />
          </div>

          {/* Preview */}
          {preview !== null && (
            <p className="text-xs text-muted-foreground">
              Resulting quantity:{" "}
              <span className={`font-medium ${willGoNegative ? "text-destructive" : "text-foreground"}`}>
                {preview} units
              </span>
              {willGoNegative && (
                <span className="text-destructive"> — exceeds available stock, server will reject</span>
              )}
              {mode === "adjust" && preview !== currentQuantity && (
                <span className="text-muted-foreground">
                  {" "}(delta: {preview - currentQuantity > 0 ? "+" : ""}{preview - currentQuantity})
                </span>
              )}
            </p>
          )}

          {/* Error state */}
          {activeMutation?.isError && (
            <div className="rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2 text-xs text-destructive">
              {getErrorMessage(activeMutation.error)}
            </div>
          )}

          {/* Action buttons */}
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={submit}
              disabled={!isValidQty || activeMutation?.isPending}
            >
              {activeMutation?.isPending ? "Saving…" : "Confirm"}
            </Button>
            <Button size="sm" variant="ghost" onClick={reset}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
