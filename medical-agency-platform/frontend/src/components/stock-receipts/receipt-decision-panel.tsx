"use client";

import { useState } from "react";
import { AlertTriangle, Check, Loader2, ShieldCheck, X } from "lucide-react";
import { useApproveStockReceipt, useRejectStockReceipt } from "@/hooks/use-stock-receipts";
import { stockReceiptDecisionError } from "@/services/stock-receipts.service";
import { formatMoney } from "@/components/stock-receipts/receipt-format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import type { StockReceiptDetail } from "@/types/stock-receipt";

/**
 * The owner's decision on a submitted bill.
 *
 * THIS IS THE ONLY PANEL IN THE APP THAT CAN MOVE LIVE STOCK, and it is shown
 * only when the receipt is PENDING_APPROVAL and the viewer is an ADMIN. The
 * server re-checks both conditions, so this component is a convenience, not the
 * control.
 *
 * Approving writes an INWARD movement for every line — creating a batch or
 * topping one up — in a single transaction, so a failure on line 7 leaves the
 * receipt unapproved and no stock posted at all. The panel says so plainly
 * before asking, because the action is not undoable from this screen: a posted
 * receipt is frozen, and correcting stock later is a separate stock movement.
 */

export function ReceiptDecisionPanel({ receipt }: { receipt: StockReceiptDetail }) {
  const [reason, setReason] = useState("");
  const [showReject, setShowReject] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const approve = useApproveStockReceipt(receipt.id);
  const reject = useRejectStockReceipt(receipt.id);
  const busy = approve.isPending || reject.isPending;

  if (receipt.status === "APPROVED") {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck size={16} className="text-emerald-600" /> Stock posted
          </CardTitle>
          <CardDescription>
            Approved by {receipt.decidedByEmail ?? "the owner"} on {receipt.inventoryPostedAt}. This
            receipt is now a posted financial and inventory document and cannot be edited. To
            correct stock later, raise a stock movement.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50">
                  <th className="px-3 py-2 text-left font-medium text-muted-foreground">Line</th>
                  <th className="px-3 py-2 text-left font-medium text-muted-foreground">Product</th>
                  <th className="px-3 py-2 text-right font-medium text-muted-foreground">Before</th>
                  <th className="px-3 py-2 text-right font-medium text-muted-foreground">After</th>
                  <th className="px-3 py-2 text-left font-medium text-muted-foreground">Batch</th>
                </tr>
              </thead>
              <tbody>
                {receipt.items.map((item) => (
                  <tr key={item.id} className="border-b last:border-0">
                    <td className="px-3 py-2 tabular-nums">{item.lineNumber}</td>
                    <td className="px-3 py-2">{item.productName ?? "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{item.quantityBefore ?? 0}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-medium">
                      {item.quantityAfter ?? "—"}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">
                      {item.batchNumber} · #{item.inventoryBatchId ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (receipt.status === "REJECTED") {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Rejected</CardTitle>
          <CardDescription>
            No stock was posted. {receipt.rejectionReason}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-xs text-muted-foreground">
            The receipt can be re-opened for correction from the staff review screen.
          </p>
        </CardContent>
      </Card>
    );
  }

  if (receipt.status !== "PENDING_APPROVAL") {
    return null;
  }

  const totalUnits = receipt.items.reduce(
    (sum, item) => sum + (item.quantity ?? 0) + (item.freeQuantity ?? 0),
    0,
  );
  const payable = receipt.items.reduce((sum, item) => sum + (item.quantity ?? 0) * Number(item.purchaseRate ?? 0), 0);

  function handleApprove() {
    setError(null);
    // On success the detail cache is invalidated, so this panel re-renders into
    // the "Stock posted" view with the per-line batch results.
    approve.mutate(reason.trim() || undefined, {
      onError: (err) => setError(stockReceiptDecisionError(err)),
    });
  }

  function handleReject() {
    setError(null);
    if (reason.trim().length < 3) {
      setError("Give a reason so staff know what to correct.");
      return;
    }
    reject.mutate(reason.trim(), {
      onError: (err) => setError(stockReceiptDecisionError(err)),
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck size={16} /> Owner decision
        </CardTitle>
        <CardDescription>
          {totalUnits} unit{totalUnits === 1 ? "" : "s"} across {receipt.items.length} line
          {receipt.items.length === 1 ? "" : "s"} · {formatMoney(payable)} of stock value. Approving
          creates or tops up the inventory batches and writes an inward movement for every line, in
          one transaction — if any line fails, nothing is posted. Warnings do not block approval, but
          they are worth reading first.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {receipt.validation.warningCount > 0 && (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950/40">
            <p className="flex items-center gap-2 text-sm font-medium text-amber-800 dark:text-amber-400">
              <AlertTriangle size={14} />
              {receipt.validation.warningCount} warning
              {receipt.validation.warningCount === 1 ? "" : "s"} to acknowledge
            </p>
            <ul className="mt-1.5 space-y-1">
              {receipt.validation.issues
                .filter((i) => i.severity === "WARNING")
                .map((issue, i) => (
                  <li key={`${issue.code}-${i}`} className="text-xs text-amber-800 dark:text-amber-300">
                    {issue.lineNumber == null ? issue.message : `Line ${issue.lineNumber}: ${issue.message}`}
                  </li>
                ))}
            </ul>
          </div>
        )}

        <div className="space-y-1">
          <Label htmlFor="receipt-reason">
            {showReject ? "Reason for rejection" : "Note (optional)"}
          </Label>
          <Input
            id="receipt-reason"
            value={reason}
            disabled={busy}
            placeholder={
              showReject
                ? "What must staff correct? This is shown to them."
                : "Anything the reviewer should know…"
            }
            onChange={(e) => setReason(e.target.value)}
          />
        </div>

        {error && (
          <p className="flex items-start gap-2 text-xs text-destructive">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" />
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          {showReject ? (
            <>
              <Button variant="destructive" onClick={handleReject} disabled={busy}>
                {reject.isPending ? <Loader2 size={14} className="animate-spin" /> : <X size={14} />}
                Confirm rejection
              </Button>
              <Button variant="ghost" onClick={() => setShowReject(false)} disabled={busy}>
                Cancel
              </Button>
            </>
          ) : (
            <>
              <Button onClick={handleApprove} disabled={busy}>
                {approve.isPending ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                {approve.isPending ? "Posting stock…" : "Approve and post stock"}
              </Button>
              <Button variant="outline" onClick={() => setShowReject(true)} disabled={busy}>
                <X size={14} /> Reject
              </Button>
            </>
          )}
          <Badge variant="outline" className="ml-auto">
            {`Reviewed by ${receipt.reviewedByEmail ?? "staff"}`}
          </Badge>
        </div>
      </CardContent>
    </Card>
  );
}
