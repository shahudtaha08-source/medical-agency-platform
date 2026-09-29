"use client";

import { useMemo, useState } from "react";
import { Plus, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useDebounce } from "@/hooks/use-debounce";
import { useCustomerCatalog } from "@/hooks/use-shop-catalog";
import { useCreateOfflineSale } from "@/hooks/use-offline-sales";
import type { CustomerCatalogItem } from "@/types/shop-catalog";
import type { OfflineSale } from "@/types/offline-sale";

const fmtINR = (value: number) =>
  "₹" +
  Number(value).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

interface SaleLine {
  medicineId: number;
  name: string;
  manufacturer: string;
  packSize: string;
  availableQuantity: number;
  quantity: number;
  unitPrice: number;
}

export interface CounterSaleFormProps {
  onCreated: (sale: OfflineSale) => void;
  onCancel: () => void;
}

function getErrorMessage(err: unknown): string {
  const e = err as { response?: { data?: { message?: string | string[] } } };
  const msg = e?.response?.data?.message;
  if (Array.isArray(msg)) return msg.join(", ");
  if (typeof msg === "string") return msg;
  return "Could not record this sale. Please try again.";
}

/**
 * Record a counter sale.
 *
 * The clerk picks products from the live shop catalogue — which already carries
 * the sellable price and the exact available quantity — sets quantities, and
 * the server allocates batches FEFO from the same pool the website sells from.
 * The client never chooses batch allocation or writes a stock figure.
 */
export function CounterSaleForm({ onCreated, onCancel }: CounterSaleFormProps) {
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebounce(query, 350);
  const [lines, setLines] = useState<SaleLine[]>([]);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [discount, setDiscount] = useState("");
  const [notes, setNotes] = useState("");
  const [success, setSuccess] = useState<OfflineSale | null>(null);

  const { data, isFetching } = useCustomerCatalog({
    page: 1,
    pageSize: 8,
    search: debouncedQuery || undefined,
  });
  const results = data?.data ?? [];

  const createMutation = useCreateOfflineSale();

  const subtotal = useMemo(
    () => lines.reduce((acc, l) => acc + l.quantity * l.unitPrice, 0),
    [lines],
  );
  const discountTotal = Number(discount || 0);
  const grandTotal = Math.max(0, subtotal - discountTotal);

  function addLine(item: CustomerCatalogItem) {
    if (lines.some((l) => l.medicineId === item.medicineId)) return;
    setLines((prev) => [
      ...prev,
      {
        medicineId: item.medicineId,
        name: item.name,
        manufacturer: item.manufacturer,
        packSize: item.packSize,
        availableQuantity: item.availableQuantity,
        quantity: 1,
        unitPrice: Number(item.finalPrice),
      },
    ]);
    setQuery("");
  }

  function updateLine(medicineId: number, patch: Partial<SaleLine>) {
    setLines((prev) =>
      prev.map((l) => (l.medicineId === medicineId ? { ...l, ...patch } : l)),
    );
  }

  function removeLine(medicineId: number) {
    setLines((prev) => prev.filter((l) => l.medicineId !== medicineId));
  }

  const validationError = useMemo(() => {
    if (lines.length === 0) return "Add at least one product.";
    if (lines.some((l) => l.quantity < 1)) return "Every quantity must be at least 1.";
    if (lines.some((l) => l.unitPrice < 0)) return "Unit price cannot be negative.";
    if (discountTotal < 0) return "Discount cannot be negative.";
    if (discountTotal > subtotal) return "Discount cannot exceed the sale total.";
    return null;
  }, [lines, discountTotal, subtotal]);

  function submit() {
    if (validationError) return;
    createMutation.mutate(
      {
        items: lines.map((l) => ({
          medicineId: l.medicineId,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
        })),
        customerName: customerName.trim() || undefined,
        customerPhone: customerPhone.trim() || undefined,
        customerEmail: customerEmail.trim() || undefined,
        discountTotal: discountTotal || undefined,
        notes: notes.trim() || undefined,
      },
      {
        onSuccess: (sale) => {
          setSuccess(sale);
          onCreated(sale);
        },
      },
    );
  }

  if (success) {
    return (
      <div className="rounded-md bg-emerald-50 dark:bg-emerald-950 border border-emerald-200 dark:border-emerald-800 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-400 space-y-1">
        <p className="font-medium">Counter sale {success.referenceNumber} recorded.</p>
        <p>{fmtINR(success.totals.grandTotal)} across {success.lineCount} line(s).</p>
        <Button variant="ghost" size="sm" className="mt-1" onClick={onCancel}>
          Close
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Product picker */}
      <div className="space-y-2">
        <Label>Add products</Label>
        <div className="flex items-center gap-2 border rounded-md px-3 py-2 bg-background">
          <Search size={14} className="text-muted-foreground shrink-0" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search the shop catalogue by name…"
            className="outline-none text-sm w-full bg-transparent"
          />
          {isFetching && <span className="text-xs text-muted-foreground">Searching…</span>}
        </div>
        {debouncedQuery && (
          <div className="space-y-1 max-h-56 overflow-auto">
            {results.length === 0 && !isFetching && (
              <p className="text-xs text-muted-foreground">No shop products matched.</p>
            )}
            {results.map((item) => {
              const already = lines.some((l) => l.medicineId === item.medicineId);
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={already || item.availableQuantity <= 0}
                  onClick={() => addLine(item)}
                  className="w-full text-left border rounded-md px-3 py-2 hover:bg-accent transition-colors disabled:opacity-50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">{item.name}</span>
                    <span className="text-xs text-muted-foreground shrink-0">
                      {fmtINR(Number(item.finalPrice))} · {item.availableQuantity} available
                    </span>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {item.manufacturer} · {item.packSize}
                    {already ? " · already added" : ""}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Lines */}
      {lines.length > 0 && (
        <div className="rounded-md border overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                <th className="px-3 py-2">Product</th>
                <th className="px-3 py-2 w-24">Qty</th>
                <th className="px-3 py-2 w-28">Unit price</th>
                <th className="px-3 py-2 text-right">Total</th>
                <th className="px-3 py-2 w-10"></th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.medicineId} className="border-b last:border-0">
                  <td className="px-3 py-2">
                    <div className="font-medium">{line.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {line.packSize} · {line.availableQuantity} available
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="number"
                      min={1}
                      value={line.quantity}
                      onChange={(e) =>
                        updateLine(line.medicineId, {
                          quantity: Math.max(1, Number(e.target.value) || 1),
                        })
                      }
                      className="w-full border rounded-md px-2 py-1 text-sm bg-background outline-none"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={line.unitPrice}
                      onChange={(e) =>
                        updateLine(line.medicineId, {
                          unitPrice: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-full border rounded-md px-2 py-1 text-sm bg-background outline-none"
                    />
                  </td>
                  <td className="px-3 py-2 text-right font-medium">
                    {fmtINR(line.quantity * line.unitPrice)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => removeLine(line.medicineId)}
                      className="text-destructive hover:opacity-80"
                      aria-label={`Remove ${line.name}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Customer + discount */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="cs-name">Customer name (optional)</Label>
          <input
            id="cs-name"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            className="w-full border rounded-md px-3 py-2 text-sm bg-background outline-none"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cs-phone">Phone (optional)</Label>
          <input
            id="cs-phone"
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
            className="w-full border rounded-md px-3 py-2 text-sm bg-background outline-none"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cs-email">Email (optional)</Label>
          <input
            id="cs-email"
            value={customerEmail}
            onChange={(e) => setCustomerEmail(e.target.value)}
            className="w-full border rounded-md px-3 py-2 text-sm bg-background outline-none"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cs-discount">Discount (₹)</Label>
          <input
            id="cs-discount"
            type="number"
            min={0}
            step="0.01"
            value={discount}
            onChange={(e) => setDiscount(e.target.value)}
            className="w-full border rounded-md px-3 py-2 text-sm bg-background outline-none"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="cs-notes">Notes (optional)</Label>
        <input
          id="cs-notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="w-full border rounded-md px-3 py-2 text-sm bg-background outline-none"
        />
      </div>

      {/* Totals */}
      <div className="rounded-md border p-4 space-y-1 text-sm">
        <div className="flex justify-between">
          <span className="text-muted-foreground">Subtotal</span>
          <span>{fmtINR(subtotal)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Discount</span>
          <span>-{fmtINR(discountTotal)}</span>
        </div>
        <div className="flex justify-between border-t pt-1 font-semibold">
          <span>Grand total</span>
          <span>{fmtINR(grandTotal)}</span>
        </div>
      </div>

      {(validationError || createMutation.isError) && (
        <div className="rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2 text-xs text-destructive">
          {createMutation.isError ? getErrorMessage(createMutation.error) : validationError}
        </div>
      )}

      <div className="flex gap-2">
        <Button
          size="sm"
          className="gap-1.5"
          disabled={!!validationError || createMutation.isPending}
          onClick={submit}
        >
          <Plus size={14} />
          {createMutation.isPending ? "Recording…" : "Record sale"}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
