"use client";

import { useState } from "react";
import { ArrowDownCircle, ArrowUpCircle, SlidersHorizontal } from "lucide-react";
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
 * INTEGRATION POINT: drop this into your existing Chunk 1 inventory
 * detail panel, passing the batch's real id + current quantity. This
 * component doesn't render the rest of the batch's details (price,
 * expiry, etc.) — it's additive, only the stock-action controls.
 */
export function StockMovementActions({ inventoryBatchId, currentQuantity }: StockMovementActionsProps) {
  const [mode, setMode] = useState<ActionMode>(null);
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");

  const stockIn = useStockIn(inventoryBatchId);
  const stockOut = useStockOut(inventoryBatchId);
  const adjust = useAdjustStock(inventoryBatchId);

  const activeMutation = mode === "in" ? stockIn : mode === "out" ? stockOut : mode === "adjust" ? adjust : null;

  const parsedQuantity = Number(quantity);
  const isValidQuantity = quantity !== "" && Number.isInteger(parsedQuantity) && (mode === "adjust" ? parsedQuantity >= 0 : parsedQuantity > 0);

  const preview =
    mode === "in" && isValidQuantity
      ? currentQuantity + parsedQuantity
      : mode === "out" && isValidQuantity
        ? currentQuantity - parsedQuantity
        : mode === "adjust" && isValidQuantity
          ? parsedQuantity
          : null;

  const reset = () => {
    setMode(null);
    setQuantity("");
    setReason("");
  };

  const submit = () => {
    if (!isValidQuantity) return;
    const onSettled = () => reset();

    if (mode === "in") stockIn.mutate({ quantity: parsedQuantity, reason: reason || undefined }, { onSuccess: onSettled });
    else if (mode === "out") stockOut.mutate({ quantity: parsedQuantity, reason: reason || undefined }, { onSuccess: onSettled });
    else if (mode === "adjust") adjust.mutate({ targetQuantity: parsedQuantity, reason: reason || undefined }, { onSuccess: onSettled });
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="text-sm text-muted-foreground">
          Current quantity: <span className="font-semibold text-foreground">{currentQuantity}</span>
        </div>
        <div className="flex gap-2">
          <Button variant={mode === "in" ? "default" : "outline"} size="sm" onClick={() => setMode(mode === "in" ? null : "in")} className="gap-1">
            <ArrowUpCircle size={14} /> Stock In
          </Button>
          <Button variant={mode === "out" ? "default" : "outline"} size="sm" onClick={() => setMode(mode === "out" ? null : "out")} className="gap-1">
            <ArrowDownCircle size={14} /> Stock Out
          </Button>
          <Button variant={mode === "adjust" ? "default" : "outline"} size="sm" onClick={() => setMode(mode === "adjust" ? null : "adjust")} className="gap-1">
            <SlidersHorizontal size={14} /> Adjust
          </Button>
        </div>
      </div>

      {mode && (
        <div className="rounded-md border p-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>{mode === "adjust" ? "New quantity" : "Quantity"}</Label>
              <Input
                type="number"
                min={mode === "adjust" ? 0 : 1}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder={mode === "adjust" ? "e.g. 80" : "e.g. 50"}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Reason (optional)</Label>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. New shipment" />
            </div>
          </div>

          {preview !== null && (
            <p className="text-xs text-muted-foreground">
              Resulting quantity: <span className="font-medium text-foreground">{preview}</span>
              {mode === "out" && preview < 0 && (
                <span className="text-destructive"> — exceeds current stock, this will be rejected</span>
              )}
            </p>
          )}

          {activeMutation?.isError && (
            <p className="text-xs text-destructive">
              {activeMutation.error instanceof Error ? activeMutation.error.message : "Something went wrong."}
            </p>
          )}

          <div className="flex gap-2">
            <Button size="sm" onClick={submit} disabled={!isValidQuantity || activeMutation?.isPending}>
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
