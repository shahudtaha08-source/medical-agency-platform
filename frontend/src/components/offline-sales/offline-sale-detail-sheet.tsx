"use client";

import { useState } from "react";
import { Ban, ReceiptText } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useOfflineSale, useVoidOfflineSale } from "@/hooks/use-offline-sales";

const fmtINR = (value: number) =>
  "₹" +
  Number(value).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtDateTime = (value: string | null | undefined) =>
  value
    ? new Date(value).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

interface OfflineSaleDetailSheetProps {
  saleId: number | null;
  canVoid: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * One counter sale in full: the exact batches each line drew from, stock
 * before/after, totals and the recording clerk. ADMIN can void a RECORDED
 * sale; the original record is preserved and a reversal movement is appended.
 */
export function OfflineSaleDetailSheet({
  saleId,
  canVoid,
  onOpenChange,
}: OfflineSaleDetailSheetProps) {
  const { data: sale, isLoading, isError } = useOfflineSale(saleId);
  const [reason, setReason] = useState("");
  const [confirmingVoid, setConfirmingVoid] = useState(false);
  const voidMutation = useVoidOfflineSale(saleId ?? 0);

  function close() {
    setReason("");
    setConfirmingVoid(false);
    voidMutation.reset();
    onOpenChange(false);
  }

  return (
    <Sheet open={saleId !== null} onOpenChange={(open) => (open ? onOpenChange(true) : close())}>
      <SheetContent className="max-w-2xl">
        {isLoading && (
          <div className="space-y-3">
            {[...Array(6)].map((_, i) => (
              <div key={i} className="h-10 bg-muted rounded animate-pulse" />
            ))}
          </div>
        )}

        {isError && (
          <div className="rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2 text-sm text-destructive">
            Couldn&apos;t load this counter sale.
          </div>
        )}

        {sale && (
          <div className="space-y-6">
            <SheetHeader>
              <SheetTitle className="flex items-center gap-2">
                <ReceiptText size={16} /> {sale.referenceNumber}
              </SheetTitle>
              <SheetDescription>{fmtDateTime(sale.createdAt)}</SheetDescription>
            </SheetHeader>

            <div className="flex flex-wrap gap-2">
              {sale.status === "VOID" ? (
                <Badge variant="destructive">Voided</Badge>
              ) : (
                <Badge variant="success">Recorded</Badge>
              )}
              {sale.customer.name && <Badge variant="outline">{sale.customer.name}</Badge>}
              {sale.customer.phone && <Badge variant="outline">{sale.customer.phone}</Badge>}
            </div>

            {sale.status === "VOID" && (
              <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                Voided {fmtDateTime(sale.voidedAt)} by {sale.voidedByEmail ?? "—"}
                {sale.voidReason ? ` · ${sale.voidReason}` : ""}
              </div>
            )}

            {/* Lines */}
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Items</h3>
              <div className="rounded-md border overflow-hidden">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                      <th className="px-3 py-2">Medicine</th>
                      <th className="px-3 py-2">Batch</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Unit</th>
                      <th className="px-3 py-2 text-right">Line total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sale.items.map((item) => (
                      <tr key={`${item.lineNumber}-${item.inventoryBatchId}`} className="border-b last:border-0">
                        <td className="px-3 py-2">
                          <div className="font-medium">{item.medicineName}</div>
                          <div className="text-xs text-muted-foreground">
                            {item.manufacturerName}
                            {item.packSize ? ` · ${item.packSize}` : ""}
                          </div>
                        </td>
                        <td className="px-3 py-2 font-mono text-xs">
                          {item.batchNumber ?? `#${item.inventoryBatchId}`}
                          {item.quantityBefore != null && item.quantityAfter != null && (
                            <div className="text-muted-foreground">
                              {item.quantityBefore} → {item.quantityAfter}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">{item.quantity}</td>
                        <td className="px-3 py-2 text-right">{fmtINR(item.unitPrice)}</td>
                        <td className="px-3 py-2 text-right font-medium">
                          {fmtINR(item.lineTotal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Totals */}
            <div className="rounded-md border p-4 space-y-1 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Subtotal</span>
                <span>{fmtINR(sale.totals.subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Discount</span>
                <span>-{fmtINR(sale.totals.discountTotal)}</span>
              </div>
              <div className="flex justify-between border-t pt-1 font-semibold">
                <span>Grand total</span>
                <span>{fmtINR(sale.totals.grandTotal)}</span>
              </div>
            </div>

            <div className="text-xs text-muted-foreground">
              Recorded by {sale.recordedBy.name ?? sale.recordedBy.email}
              {sale.notes ? ` · ${sale.notes}` : ""}
            </div>

            {/* Void (ADMIN only) */}
            {canVoid && sale.status === "RECORDED" && (
              <div className="rounded-md border border-destructive/30 p-4 space-y-3">
                <h3 className="text-sm font-semibold flex items-center gap-2 text-destructive">
                  <Ban size={14} /> Void this sale
                </h3>
                <p className="text-xs text-muted-foreground">
                  Returns the units to the exact batches they left. The sale record is
                  kept; a reversal movement is appended.
                </p>
                {!confirmingVoid ? (
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => setConfirmingVoid(true)}
                  >
                    Void sale
                  </Button>
                ) : (
                  <div className="space-y-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="void-reason">Reason (optional)</Label>
                      <input
                        id="void-reason"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="e.g. mis-keyed quantity"
                        className="w-full border rounded-md px-3 py-2 text-sm bg-background outline-none"
                      />
                    </div>
                    {voidMutation.isError && (
                      <p className="text-xs text-destructive">
                        {(voidMutation.error as { response?: { data?: { message?: string } } })
                          ?.response?.data?.message ?? "Could not void this sale."}
                      </p>
                    )}
                    <div className="flex gap-2">
                      <Button
                        variant="destructive"
                        size="sm"
                        disabled={voidMutation.isPending}
                        onClick={() =>
                          voidMutation.mutate(reason || undefined, {
                            onSuccess: () => {
                              setConfirmingVoid(false);
                              setReason("");
                            },
                          })
                        }
                      >
                        {voidMutation.isPending ? "Voiding…" : "Confirm void"}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setConfirmingVoid(false)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
