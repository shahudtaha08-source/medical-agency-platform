"use client";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { useDeleteInventoryBatch } from "@/hooks/use-inventory";
import { useMovements } from "@/hooks/use-stock-movements";
import type { InventoryBatch } from "@/types/inventory";

function extractApiError(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string | string[] } } };
  const msg = e?.response?.data?.message;
  if (Array.isArray(msg)) return msg.join(", ");
  if (typeof msg === "string") return msg;
  return fallback;
}

/**
 * Delete InventoryBatch confirmation (DELETE /inventory/batches/:id).
 * Only rendered for ADMIN — the backend route is @Roles(ADMIN), Staff gets 403.
 *
 * Backend behavior: remove() physically deletes the batch row and the
 * stock_movements FK is ON DELETE CASCADE, so any movement history on the batch
 * (including order allocations recorded as OUTWARD movements) is permanently
 * removed with it. The confirmation therefore surfaces the movement history
 * count and remaining quantity before an admin can confirm.
 */
export function BatchDeleteSheet({
  batch,
  onOpenChange,
  onDeleted,
}: {
  batch: InventoryBatch | null;
  onOpenChange: (open: boolean) => void;
  onDeleted: (batchNumber: string) => void;
}) {
  const deleteMutation = useDeleteInventoryBatch();

  const { data: movements } = useMovements(batch?.id ?? 0, 1, 1);
  const movementCount = movements?.meta.total ?? 0;

  const hasHistory = (batch?.quantity ?? 0) > 0 || movementCount > 0;

  const confirmDelete = () => {
    if (!batch) return;
    deleteMutation.mutate(batch.id, {
      onSuccess: () => {
        const number = batch.batchNumber;
        onOpenChange(false);
        deleteMutation.reset();
        onDeleted(number);
      },
    });
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) deleteMutation.reset();
    onOpenChange(open);
  };

  return (
    <Sheet open={batch !== null} onOpenChange={handleOpenChange}>
      <SheetContent>
        {batch && (
          <>
            <SheetHeader>
              <SheetTitle>Delete inventory batch</SheetTitle>
              <SheetDescription>
                Review the impact before permanently deleting this batch.
              </SheetDescription>
            </SheetHeader>

            <div className="space-y-3 mt-6">
              <div className="rounded-md border border-destructive/30 bg-destructive/5 p-4 space-y-3">
                <p className="text-sm font-medium">
                  Delete batch &ldquo;{batch.batchNumber}&rdquo;?
                </p>
                <p className="text-xs text-muted-foreground">
                  {batch.medicine?.name ?? `Medicine #${batch.medicineId}`} · expires{" "}
                  {new Date(batch.expiryDate).toLocaleDateString()}
                </p>

                {hasHistory && (
                  <div className="rounded-md bg-amber-50 dark:bg-amber-950 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-700 dark:text-amber-400 space-y-1">
                    <p>
                      <strong>{batch.quantity}</strong> unit{batch.quantity !== 1 ? "s" : ""}{" "}
                      still in stock · <strong>{movementCount}</strong> recorded stock
                      movement{movementCount !== 1 ? "s" : ""}.
                    </p>
                    <p>
                      Deleting permanently removes the batch{" "}
                      <em>and its entire movement history</em>, including order
                      allocations. This cannot be undone.
                    </p>
                  </div>
                )}

                <p className="text-xs text-muted-foreground">This action cannot be undone.</p>

                {deleteMutation.isError && (
                  <p className="text-xs text-destructive">
                    {extractApiError(deleteMutation.error, "Could not delete this batch.")}
                  </p>
                )}

                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={confirmDelete}
                    disabled={deleteMutation.isPending}
                  >
                    {deleteMutation.isPending ? "Deleting…" : "Yes, delete batch"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => handleOpenChange(false)}>
                    Cancel
                  </Button>
                </div>
              </div>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}