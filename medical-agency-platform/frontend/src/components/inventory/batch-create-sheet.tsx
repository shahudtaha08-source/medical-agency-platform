"use client";

import { useState } from "react";
import { Search, X } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDebounce } from "@/hooks/use-debounce";
import { useMedicines } from "@/hooks/use-medicines";
import { useAllSuppliers } from "@/hooks/use-suppliers";
import { useCreateInventoryBatch } from "@/hooks/use-inventory";

interface PickedMedicine {
  id: number;
  name: string;
  manufacturerName: string;
  packSizeRaw: string;
}

function extractApiError(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string | string[] } } };
  const msg = e?.response?.data?.message;
  if (Array.isArray(msg)) return msg.join(", ");
  if (typeof msg === "string") return msg;
  return fallback;
}

/**
 * Create InventoryBatch sheet (POST /inventory/batches).
 * Mirrors CreateInventoryBatchDto: medicineId (picked from Master search),
 * batchNumber, expiryDate, quantity, purchasePrice, sellingPrice,
 * plus optional minimumStockThreshold and supplierId.
 */
export function BatchCreateSheet({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (batchNumber: string) => void;
}) {
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebounce(query, 350);
  const [picked, setPicked] = useState<PickedMedicine | null>(null);
  const [batchNumber, setBatchNumber] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [quantity, setQuantity] = useState("");
  const [purchasePrice, setPurchasePrice] = useState("");
  const [sellingPrice, setSellingPrice] = useState("");
  const [minimumStockThreshold, setMinimumStockThreshold] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const { data: results, isFetching } = useMedicines({
    page: 1,
    pageSize: 8,
    search: debouncedQuery || undefined,
  });

  const { data: suppliers } = useAllSuppliers();
  const create = useCreateInventoryBatch();

  const reset = () => {
    setQuery("");
    setPicked(null);
    setBatchNumber("");
    setExpiryDate("");
    setQuantity("");
    setPurchasePrice("");
    setSellingPrice("");
    setMinimumStockThreshold("");
    setSupplierId("");
    setFormError(null);
    create.reset();
  };

  const quantityValue = quantity === "" ? NaN : Number(quantity);
  const purchaseValue = purchasePrice === "" ? NaN : Number(purchasePrice);
  const sellingValue = sellingPrice === "" ? NaN : Number(sellingPrice);
  const thresholdValue = minimumStockThreshold === "" ? NaN : Number(minimumStockThreshold);
  const isInteger = (n: number) => Number.isInteger(n);
  const isValid =
    picked !== null &&
    batchNumber.trim() !== "" &&
    expiryDate !== "" &&
    quantity !== "" &&
    isInteger(quantityValue) &&
    quantityValue >= 0 &&
    purchasePrice !== "" &&
    !Number.isNaN(purchaseValue) &&
    purchaseValue >= 0 &&
    sellingPrice !== "" &&
    !Number.isNaN(sellingValue) &&
    sellingValue >= 0 &&
    (minimumStockThreshold === "" ||
      (isInteger(thresholdValue) && thresholdValue >= 0)) &&
    (supplierId === "" || !Number.isNaN(Number(supplierId)));

  const submit = () => {
    if (!picked || !isValid) return;
    setFormError(null);
    create.mutate(
      {
        medicineId: picked.id,
        batchNumber: batchNumber.trim(),
        expiryDate,
        quantity: quantityValue,
        purchasePrice: purchaseValue,
        sellingPrice: sellingValue,
        ...(minimumStockThreshold !== "" ? { minimumStockThreshold: thresholdValue } : {}),
        ...(supplierId !== "" ? { supplierId: Number(supplierId) } : {}),
      },
      {
        onSuccess: () => {
          onCreated(batchNumber.trim());
          reset();
          onOpenChange(false);
        },
        onError: (err) => {
          setFormError(
            extractApiError(err, "Could not create this inventory batch."),
          );
        },
      },
    );
  };

  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) reset(); onOpenChange(o); }}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Add inventory batch</SheetTitle>
          <SheetDescription>
            Pick an existing Master Medicine, then enter batch details. The batch
            is created against the selected medicine.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-5 mt-4">
          {!picked ? (
            <>
              <div className="space-y-1.5">
                <Label>Medicine (required)</Label>
                <div className="flex items-center gap-2 border rounded-md px-3 py-2 bg-background">
                  <Search size={14} className="text-muted-foreground shrink-0" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search the Master Catalog by name…"
                    className="outline-none text-sm w-full bg-transparent"
                    autoFocus
                  />
                </div>
              </div>

              <div className="space-y-1.5 max-h-72 overflow-auto">
                {isFetching && <p className="text-xs text-muted-foreground">Searching…</p>}
                {!isFetching && debouncedQuery && (results?.data.length ?? 0) === 0 && (
                  <p className="text-xs text-muted-foreground">No Master Medicines matched.</p>
                )}
                {!debouncedQuery && (
                  <p className="text-xs text-muted-foreground">
                    Type at least a few letters to search the Master Catalog.
                  </p>
                )}
                {results?.data.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className="w-full text-left border rounded-md px-3 py-2 hover:bg-accent transition-colors"
                    onClick={() =>
                      setPicked({
                        id: m.id,
                        name: m.name,
                        manufacturerName: m.manufacturer?.name ?? "—",
                        packSizeRaw: m.packSizeRaw,
                      })
                    }
                  >
                    <div className="text-sm font-medium">{m.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {m.manufacturer?.name} · {m.packSizeRaw}
                    </div>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              {/* Selected medicine summary */}
              <div className="border rounded-md px-3 py-2.5 bg-muted/40 flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-medium">{picked.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {picked.manufacturerName} · {picked.packSizeRaw}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="gap-1 shrink-0"
                  onClick={() => setPicked(null)}
                >
                  <X size={14} /> Change
                </Button>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="batch-number">Batch number *</Label>
                <Input
                  id="batch-number"
                  value={batchNumber}
                  onChange={(e) => setBatchNumber(e.target.value)}
                  placeholder="e.g. F2QA-BATCH-001"
                  maxLength={100}
                />
                <p className="text-xs text-muted-foreground">
                  Must be unique for this medicine.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="batch-expiry">Expiry date *</Label>
                <Input
                  id="batch-expiry"
                  type="date"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="batch-quantity">Quantity (units) *</Label>
                <Input
                  id="batch-quantity"
                  type="number"
                  min="0"
                  step="1"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  placeholder="0"
                />
                {quantity !== "" && (!isInteger(quantityValue) || quantityValue < 0) && (
                  <p className="text-xs text-destructive">Quantity must be a whole number ≥ 0.</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="batch-purchase-price">Purchase price (₹) *</Label>
                  <Input
                    id="batch-purchase-price"
                    type="number"
                    min="0"
                    step="0.01"
                    value={purchasePrice}
                    onChange={(e) => setPurchasePrice(e.target.value)}
                    placeholder="0.00"
                  />
                  {purchasePrice !== "" && (Number.isNaN(purchaseValue) || purchaseValue < 0) && (
                    <p className="text-xs text-destructive">Must be a number ≥ 0.</p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="batch-selling-price">Selling price (₹) *</Label>
                  <Input
                    id="batch-selling-price"
                    type="number"
                    min="0"
                    step="0.01"
                    value={sellingPrice}
                    onChange={(e) => setSellingPrice(e.target.value)}
                    placeholder="0.00"
                  />
                  {sellingPrice !== "" && (Number.isNaN(sellingValue) || sellingValue < 0) && (
                    <p className="text-xs text-destructive">Must be a number ≥ 0.</p>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="batch-threshold">Minimum stock threshold (optional)</Label>
                <Input
                  id="batch-threshold"
                  type="number"
                  min="0"
                  step="1"
                  value={minimumStockThreshold}
                  onChange={(e) => setMinimumStockThreshold(e.target.value)}
                  placeholder="0"
                />
                {minimumStockThreshold !== "" &&
                  (!isInteger(thresholdValue) || thresholdValue < 0) && (
                    <p className="text-xs text-destructive">Threshold must be a whole number ≥ 0.</p>
                  )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="batch-supplier">Supplier (optional)</Label>
                <select
                  id="batch-supplier"
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <option value="">No supplier</option>
                  {(suppliers ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <p className="text-xs text-muted-foreground">
                Purchase/selling price are batch-cost economics — they never change
                the customer-facing Shop Catalog price.
              </p>

              {create.isError && (
                <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                  {formError}
                </div>
              )}

              <div className="flex gap-2 justify-end">
                <Button variant="outline" onClick={() => { reset(); onOpenChange(false); }}>
                  Cancel
                </Button>
                <Button onClick={submit} disabled={!isValid || create.isPending}>
                  {create.isPending ? "Creating…" : "Create batch"}
                </Button>
              </div>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}