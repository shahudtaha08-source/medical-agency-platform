"use client";

import { TriangleAlert } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { useTraceabilityBatch } from "@/hooks/use-traceability";
import { MovementTimeline } from "@/components/traceability/movement-timeline";
import {
  STOCK_STATUS_META,
  expiryTone,
  fmtDate,
  fmtDateTime,
  fmtINR,
} from "@/components/traceability/traceability-format";

interface TraceabilityDetailSheetProps {
  batchId: number | null;
  onOpenChange: (open: boolean) => void;
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-sm font-medium break-words">{value}</div>
    </div>
  );
}

/**
 * ADMIN-only traceability detail: who supplied and received the batch, every
 * approved source bill, the reconciled quantities, and the full movement trail.
 */
export function TraceabilityDetailSheet({
  batchId,
  onOpenChange,
}: TraceabilityDetailSheetProps) {
  const { data: batch, isLoading, isError } = useTraceabilityBatch(batchId);

  return (
    <Sheet open={batchId !== null} onOpenChange={onOpenChange}>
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
            Couldn&apos;t load this batch.
          </div>
        )}

        {batch && (
          <div className="space-y-6">
            <SheetHeader>
              <SheetTitle>{batch.medicine.name}</SheetTitle>
              <SheetDescription>
                {batch.medicine.company ?? "—"} · Batch {batch.batchNumber}
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-wrap gap-2">
              <Badge variant={STOCK_STATUS_META[batch.stockStatus].variant}>
                {STOCK_STATUS_META[batch.stockStatus].label}
              </Badge>
              <Badge variant={expiryTone(batch.daysToExpiry)}>
                Expires {fmtDate(batch.expiryDate)}
              </Badge>
              <Badge variant="outline">
                {batch.medicine.packSize}
              </Badge>
              {batch.medicine.isDiscontinued && (
                <Badge variant="destructive">Discontinued</Badge>
              )}
            </div>

            {/* Quantities — every figure derived from the movement ledger. */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              <Field label="Received" value={batch.quantities.received} />
              <Field label="Remaining" value={batch.quantities.remaining} />
              <Field label="Sold" value={batch.quantities.sold} />
              <Field
                label="Paid / Free"
                value={`${batch.quantities.paidQuantity} / ${batch.quantities.freeQuantity}`}
              />
              <Field
                label="Sold online / counter"
                value={`${batch.quantities.soldOnline} / ${batch.quantities.soldOffline}`}
              />
              <Field
                label="Other in / out"
                value={`${batch.quantities.otherIn} / ${batch.quantities.otherOut}`}
              />
            </div>

            {batch.quantities.ledgerDrift !== 0 && (
              <div className="rounded-md bg-amber-50 dark:bg-amber-950 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-700 dark:text-amber-400 flex items-start gap-2">
                <TriangleAlert size={14} className="mt-0.5 shrink-0" />
                <span>
                  Ledger drift of {batch.quantities.ledgerDrift}: the batch row and the
                  movement trail disagree. Investigate before trusting the remaining
                  figure.
                </span>
              </div>
            )}

            {/* Supplier */}
            <div className="rounded-md border p-4 space-y-3">
              <h3 className="text-sm font-semibold">Supplier</h3>
              {batch.supplier ? (
                <div className="grid grid-cols-2 gap-4">
                  <Field label="Name" value={batch.supplier.name ?? "—"} />
                  <Field label="GSTIN" value={batch.supplier.gstin ?? "—"} />
                  <Field label="Contact" value={batch.supplier.contactPerson ?? "—"} />
                  <Field label="Phone" value={batch.supplier.phone ?? "—"} />
                  <Field label="Email" value={batch.supplier.email ?? "—"} />
                  <Field label="Address" value={batch.supplier.address ?? "—"} />
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No supplier is linked to this batch.
                </p>
              )}
              <div className="grid grid-cols-2 gap-4 pt-2 border-t">
                <Field label="Purchase price" value={fmtINR(batch.purchasePrice)} />
                <Field label="Selling price" value={fmtINR(batch.sellingPrice)} />
              </div>
            </div>

            {/* Approved source bills */}
            <div className="space-y-3">
              <h3 className="text-sm font-semibold">
                Source bills ({batch.receipts?.length ?? 0})
              </h3>
              {(batch.receipts?.length ?? 0) === 0 && (
                <p className="text-sm text-muted-foreground">
                  No approved supplier bill posted into this batch.
                </p>
              )}
              <ul className="space-y-2">
                {batch.receipts?.map((r) => (
                  <li key={r.receiptId} className="rounded-md border px-3 py-2.5 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-medium">
                        {r.receiptNumber}
                      </span>
                      {r.invoiceNumber && (
                        <span className="text-xs text-muted-foreground">
                          Invoice {r.invoiceNumber}
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground ml-auto">
                        Posted {fmtDate(r.inventoryPostedAt ?? r.uploadedAt)}
                      </span>
                    </div>
                    <div className="text-xs text-muted-foreground grid sm:grid-cols-2 gap-x-4">
                      <span>
                        Billed supplier: {r.billedSupplier.name ?? "—"}
                        {r.billedSupplier.gstin ? ` (${r.billedSupplier.gstin})` : ""}
                      </span>
                      <span>
                        Line qty {r.lineQuantity ?? 0}
                        {r.freeQuantity > 0 ? ` + ${r.freeQuantity} free` : ""} ·{" "}
                        {fmtINR(r.lineTotal)}
                      </span>
                      <span>Uploaded by {r.uploadedBy.name ?? r.uploadedBy.email ?? "—"}</span>
                      <span>
                        Approved by{" "}
                        {r.approvedBy
                          ? `${r.approvedBy.name ?? r.approvedBy.email ?? "—"} · ${fmtDateTime(r.approvedBy.at)}`
                          : "—"}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <div className="border-t pt-6">
              <MovementTimeline batchId={batch.id} />
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
