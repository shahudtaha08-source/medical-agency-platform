"use client";

import { useEffect, useMemo, useState } from "react";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { Search, Store, PlusCircle, Pencil, Power, Check, X } from "lucide-react";
import { DataTable } from "@/components/data-table/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useDebounce } from "@/hooks/use-debounce";
import { useMedicines } from "@/hooks/use-medicines";
import {
  useCreateShopMedicine,
  useShopMedicines,
  useUpdateShopMedicine,
} from "@/hooks/use-shop-catalog";
import type { ShopMedicine } from "@/types/shop-catalog";

const fmtINR = (value: string) =>
  "₹" + Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Pull a human-readable message out of the backend's ApiError shape. */
function extractApiError(err: unknown, fallback: string): string {
  if (err && typeof err === "object" && "response" in err) {
    const resp = (err as { response?: { data?: { message?: unknown } } }).response;
    const msg = resp?.data?.message;
    if (typeof msg === "string" && msg.length > 0) return msg;
    if (Array.isArray(msg) && msg.length > 0) return msg.join("; ");
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

/**
 * Shared Shop Catalog management surface for STAFF and ADMIN.
 *
 * Staff and Admin get identical capability (the backend authorizes both the
 * same way) — this single component is reused by both portals so the two
 * pages can never drift apart. Master MRP appears here deliberately as a
 * STAFF REFERENCE column; the customer surface (/api/catalog) never sees it.
 */
export function ShopCatalogManager() {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 350);
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 });
  const [addOpen, setAddOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<ShopMedicine | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Clear the success banner automatically so it never goes stale.
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const { data, isLoading, isError, error } = useShopMedicines({
    page: pagination.pageIndex + 1,
    pageSize: pagination.pageSize,
    search: debouncedSearch || undefined,
  });

  const toggle = useUpdateShopMedicine(editTarget?.id ?? 0);

  const columns = useMemo<ColumnDef<ShopMedicine>[]>(
    () => [
      {
        accessorKey: "medicine.name",
        header: "Medicine",
        cell: ({ row }) => <span className="font-medium">{row.original.medicine?.name}</span>,
      },
      {
        id: "manufacturer",
        header: "Manufacturer",
        cell: ({ row }) => row.original.medicine?.manufacturer?.name ?? "—",
      },
      {
        id: "packSize",
        header: "Pack size",
        cell: ({ row }) => row.original.medicine?.packSizeRaw ?? "—",
      },
      {
        accessorKey: "sellingPrice",
        header: "Shop price",
        cell: ({ row }) => fmtINR(row.original.sellingPrice),
      },
      {
        accessorKey: "discountPercent",
        header: "Discount",
        cell: ({ row }) =>
          row.original.discountPercent ? `${Number(row.original.discountPercent).toFixed(0)}%` : "—",
      },
      {
        accessorKey: "finalPrice",
        header: "Final price",
        cell: ({ row }) => <span className="font-semibold">{fmtINR(row.original.finalPrice)}</span>,
      },
      {
        id: "masterMrp",
        header: "MRP (ref)",
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs">
            {row.original.medicine?.priceOnRequest ? "On request" : fmtINR(row.original.medicine?.mrp ?? "0")}
          </span>
        ),
      },
      {
        accessorKey: "isActive",
        header: "Status",
        cell: ({ row }) =>
          row.original.isActive ? (
            <Badge variant="success">Active</Badge>
          ) : (
            <Badge variant="secondary">Inactive</Badge>
          ),
      },
      {
        id: "actions",
        header: "",
        cell: ({ row }) => (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="gap-1"
              onClick={(e) => {
                e.stopPropagation();
                setEditTarget(row.original);
              }}
            >
              <Pencil size={14} /> Edit
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="gap-1"
              disabled={toggle.isPending}
              onClick={(e) => {
                e.stopPropagation();
                const entry = row.original;
                toggle.mutate(
                  { isActive: !entry.isActive },
                  {
                    onSuccess: () =>
                      setNotice(
                        `"${entry.medicine?.name}" ${entry.isActive ? "deactivated" : "activated"}.`,
                      ),
                  },
                );
              }}
            >
              <Power size={14} /> {row.original.isActive ? "Deactivate" : "Activate"}
            </Button>
          </div>
        ),
      },
    ],
    [toggle],
  );

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="font-display text-2xl font-semibold">Shop Catalog</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Medicines the shop actively sells. Customers only see <strong>active</strong> entries
            with the shop&apos;s own pricing.
          </p>
        </div>
        <Button className="gap-2" onClick={() => setAddOpen(true)}>
          <PlusCircle size={16} /> Add medicine
        </Button>
      </div>

      {notice && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 px-4 py-2.5 text-sm text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
          <Check size={14} /> {notice}
        </div>
      )}

      <div className="flex items-center gap-2 border rounded-lg px-3 py-2 max-w-sm bg-background">
        <Search size={14} className="text-muted-foreground" />
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPagination((p) => ({ ...p, pageIndex: 0 }));
          }}
          placeholder="Search shop catalog by medicine name…"
          className="outline-none text-sm w-full bg-transparent"
        />
      </div>

      {isError ? (
        <div className="rounded-xl border border-dashed p-16 flex flex-col items-center justify-center text-center">
          <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center mb-4">
            <Store size={20} className="text-muted-foreground" />
          </div>
          <h3 className="font-semibold mb-1">Couldn&apos;t load the Shop Catalog</h3>
          <p className="text-sm text-muted-foreground max-w-md">
            {extractApiError(error, "Unknown error")}. Note: the shop_medicines table must exist
            in the database before this page can list entries.
          </p>
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={data?.data ?? []}
          isLoading={isLoading}
          manualPagination
          pageCount={data?.meta.totalPages ?? 0}
          pagination={pagination}
          onPaginationChange={setPagination}
        />
      )}

      <AddShopMedicineSheet
        open={addOpen}
        onOpenChange={setAddOpen}
        onCreated={(name) => setNotice(`"${name}" added to the Shop Catalog.`)}
      />

      <EditShopMedicineSheet
        target={editTarget}
        onOpenChange={(open) => !open && setEditTarget(null)}
        onUpdated={(name) => setNotice(`"${name}" updated.`)}
      />
    </div>
  );
}

/** Identifying info shown for a picked Master Medicine — prevents wrong selection. */
interface PickedMedicine {
  id: number;
  name: string;
  manufacturerName: string;
  packSizeRaw: string;
  mrp: string;
}

/**
 * Add-to-catalog sheet: pick an EXISTING Master Medicine via the existing
 * Master search API/hook, then set shop pricing. Never creates a Medicine.
 */
function AddShopMedicineSheet({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (medicineName: string) => void;
}) {
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebounce(query, 350);
  const [picked, setPicked] = useState<PickedMedicine | null>(null);
  const [sellingPrice, setSellingPrice] = useState("");
  const [discount, setDiscount] = useState("");
  const [active, setActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const { data: results, isFetching } = useMedicines({
    page: 1,
    pageSize: 8,
    search: debouncedQuery || undefined,
  });

  const create = useCreateShopMedicine();

  const reset = () => {
    setQuery("");
    setPicked(null);
    setSellingPrice("");
    setDiscount("");
    setActive(true);
    setFormError(null);
    create.reset();
  };

  const priceValue = Number(sellingPrice);
  const discountValue = discount === "" ? null : Number(discount);
  const isValid =
    picked !== null &&
    sellingPrice !== "" &&
    !Number.isNaN(priceValue) &&
    priceValue >= 0 &&
    (discountValue === null || (!Number.isNaN(discountValue) && discountValue >= 0 && discountValue <= 100));

  const submit = () => {
    if (!picked || !isValid) return;
    setFormError(null);
    create.mutate(
      {
        medicineId: picked.id,
        sellingPrice: priceValue,
        ...(discountValue !== null ? { discountPercent: discountValue } : {}),
      },
      {
        onSuccess: (created) => {
          onCreated(created.medicine?.name ?? picked.name);
          reset();
          onOpenChange(false);
        },
        onError: (err) => {
          setFormError(
            extractApiError(err, "Could not add this medicine to the Shop Catalog."),
          );
        },
      },
    );
  };

  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) reset(); onOpenChange(o); }}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Add to Shop Catalog</SheetTitle>
          <SheetDescription>
            Pick an existing Master Medicine — a new Medicine record is never created here.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-5 mt-4">
          {!picked ? (
            <>
              <div className="space-y-1.5">
                <Label>Master Medicine (required)</Label>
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
                        mrp: m.mrp,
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
              {/* Selected medicine summary — name + manufacturer + pack size per requirement */}
              <div className="border rounded-md px-3 py-2.5 bg-muted/40 flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-medium">{picked.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {picked.manufacturerName} · {picked.packSizeRaw}
                  </div>
                  <div className="text-xs text-muted-foreground mt-1">
                    Master MRP (reference only): {fmtINR(picked.mrp)}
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
                <Label htmlFor="shop-selling-price">Shop selling price (₹) *</Label>
                <Input
                  id="shop-selling-price"
                  type="number"
                  min="0"
                  step="0.01"
                  value={sellingPrice}
                  onChange={(e) => setSellingPrice(e.target.value)}
                  placeholder="19.00"
                />
                {sellingPrice !== "" && (Number.isNaN(priceValue) || priceValue < 0) && (
                  <p className="text-xs text-destructive">Price must be a number ≥ 0.</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="shop-discount">Discount percent (optional, 0–100)</Label>
                <Input
                  id="shop-discount"
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value)}
                  placeholder="5"
                />
                {discountValue !== null && (Number.isNaN(discountValue) || discountValue < 0 || discountValue > 100) && (
                  <p className="text-xs text-destructive">Discount must be between 0 and 100.</p>
                )}
              </div>

              <div className="flex items-center gap-2">
                <input
                  id="shop-active"
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="h-4 w-4 accent-emerald-600"
                />
                <Label htmlFor="shop-active" className="font-normal">
                  Active — visible in the customer catalog
                </Label>
              </div>

              <p className="text-xs text-muted-foreground">
                The final customer price is computed by the backend (selling price minus
                discount). Master MRP is never used for customer pricing.
              </p>

              {formError && (
                <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                  {formError}
                </div>
              )}

              <div className="flex gap-2 justify-end">
                <Button variant="outline" onClick={() => { reset(); onOpenChange(false); }}>
                  Cancel
                </Button>
                <Button onClick={submit} disabled={!isValid || create.isPending}>
                  {create.isPending ? "Adding…" : "Add to Shop Catalog"}
                </Button>
              </div>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/**
 * Edit sheet: shop price / discount / active only. medicineId is immutable
 * per backend contract — the UI never offers changing it.
 */
function EditShopMedicineSheet({
  target,
  onOpenChange,
  onUpdated,
}: {
  target: ShopMedicine | null;
  onOpenChange: (open: boolean) => void;
  onUpdated: (medicineName: string) => void;
}) {
  const [sellingPrice, setSellingPrice] = useState("");
  const [discount, setDiscount] = useState("");
  const [active, setActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const update = useUpdateShopMedicine(target?.id ?? 0);

  // Prefill whenever a different entry is opened.
  useEffect(() => {
    if (target) {
      setSellingPrice(target.sellingPrice);
      setDiscount(target.discountPercent ?? "");
      setActive(target.isActive);
      setFormError(null);
      update.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  if (!target) {
    return (
      <Sheet open={false} onOpenChange={onOpenChange}>
        <SheetContent />
      </Sheet>
    );
  }

  const priceValue = Number(sellingPrice);
  const discountValue = discount === "" ? null : Number(discount);
  const isValid =
    sellingPrice !== "" &&
    !Number.isNaN(priceValue) &&
    priceValue >= 0 &&
    (discountValue === null || (!Number.isNaN(discountValue) && discountValue >= 0 && discountValue <= 100));

  const submit = () => {
    if (!isValid) return;
    setFormError(null);
    update.mutate(
      {
        sellingPrice: priceValue,
        // Empty discount field explicitly removes an existing discount (null).
        discountPercent: discountValue,
        isActive: active,
      },
      {
        onSuccess: (updated) => {
          onUpdated(updated.medicine?.name ?? target.medicine?.name ?? "Entry");
          onOpenChange(false);
        },
        onError: (err) => setFormError(extractApiError(err, "Could not update this entry.")),
      },
    );
  };

  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Edit Shop Catalog entry</SheetTitle>
          <SheetDescription>
            {target.medicine?.name} · {target.medicine?.manufacturer?.name} ·{" "}
            {target.medicine?.packSizeRaw}
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-5 mt-4">
          {/* Medicine identity — display only, immutable by backend contract */}
          <div className="border rounded-md px-3 py-2.5 bg-muted/40 text-sm">
            <div className="font-medium">{target.medicine?.name}</div>
            <div className="text-xs text-muted-foreground">
              Master Medicine #{target.medicineId} — linked medicine cannot be changed.
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edit-selling-price">Shop selling price (₹)</Label>
            <Input
              id="edit-selling-price"
              type="number"
              min="0"
              step="0.01"
              value={sellingPrice}
              onChange={(e) => setSellingPrice(e.target.value)}
            />
            {sellingPrice !== "" && (Number.isNaN(priceValue) || priceValue < 0) && (
              <p className="text-xs text-destructive">Price must be a number ≥ 0.</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edit-discount">Discount percent (0–100)</Label>
            <Input
              id="edit-discount"
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
              placeholder="e.g. 5 — leave empty for no discount"
            />
            {discountValue !== null && (Number.isNaN(discountValue) || discountValue < 0 || discountValue > 100) && (
              <p className="text-xs text-destructive">Discount must be between 0 and 100.</p>
            )}
            <p className="text-xs text-muted-foreground">Leave empty to remove the discount.</p>
          </div>

          <div className="flex items-center gap-2">
            <input
              id="edit-active"
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="h-4 w-4 accent-emerald-600"
            />
            <Label htmlFor="edit-active" className="font-normal">
              Active — visible in the customer catalog
            </Label>
          </div>

          {formError && (
            <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {formError}
            </div>
          )}

          <div className="flex gap-2 justify-end">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={!isValid || update.isPending}>
              {update.isPending ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
