"use client";

import { useMemo, useState } from "react";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { Building2, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { DataTable } from "@/components/data-table/data-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  useCreateSupplier,
  useDeleteSupplier,
  useSuppliers,
  useUpdateSupplier,
} from "@/hooks/use-suppliers";
import { useDebounce } from "@/hooks/use-debounce";
import type { Supplier } from "@/types/supplier";

// ── Inline form (create / edit) ────────────────────────────────────────────

interface SupplierFormProps {
  initial?: string;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  onSubmit: (name: string) => void;
  onCancel: () => void;
  submitLabel: string;
}

function SupplierForm({
  initial = "",
  isPending,
  isError,
  error,
  onSubmit,
  onCancel,
  submitLabel,
}: SupplierFormProps) {
  const [name, setName] = useState(initial);
  const trimmed = name.trim();
  const isValid = trimmed.length >= 2 && trimmed.length <= 200;

  function getErrorMessage(err: unknown): string {
    const e = err as { response?: { data?: { message?: string | string[] } } };
    const msg = e?.response?.data?.message;
    if (Array.isArray(msg)) return msg.join(", ");
    if (typeof msg === "string") return msg;
    return "Something went wrong. Please try again.";
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="supplier-name">Supplier name</Label>
        <Input
          id="supplier-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Sun Pharma Distributors"
          maxLength={200}
          autoFocus
        />
        <p className="text-xs text-muted-foreground">Must be unique, 2–200 characters.</p>
      </div>

      {isError && (
        <div className="rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2 text-xs text-destructive">
          {getErrorMessage(error)}
        </div>
      )}

      <div className="flex gap-2">
        <Button
          size="sm"
          onClick={() => onSubmit(trimmed)}
          disabled={!isValid || isPending}
        >
          {isPending ? "Saving…" : submitLabel}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

// ── Delete confirmation inline ─────────────────────────────────────────────

interface DeleteConfirmProps {
  supplier: Supplier;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  onConfirm: () => void;
  onCancel: () => void;
}

function DeleteConfirm({
  supplier,
  isPending,
  isError,
  error,
  onConfirm,
  onCancel,
}: DeleteConfirmProps) {
  function getErrorMessage(err: unknown): string {
    const e = err as { response?: { data?: { message?: string | string[] } } };
    const msg = e?.response?.data?.message;
    if (Array.isArray(msg)) return msg.join(", ");
    if (typeof msg === "string") return msg;
    return "Something went wrong.";
  }

  return (
    <div className="space-y-3 rounded-md border border-destructive/30 bg-destructive/5 p-4">
      <p className="text-sm font-medium">Delete &ldquo;{supplier.name}&rdquo;?</p>
      {supplier._count.inventoryBatches > 0 && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          This supplier is linked to{" "}
          <strong>{supplier._count.inventoryBatches}</strong> inventory batch
          {supplier._count.inventoryBatches !== 1 ? "es" : ""}. Those batches will have their
          supplier reference cleared — they will <em>not</em> be deleted.
        </p>
      )}
      <p className="text-xs text-muted-foreground">This action cannot be undone.</p>
      {isError && (
        <p className="text-xs text-destructive">{getErrorMessage(error)}</p>
      )}
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="destructive"
          onClick={onConfirm}
          disabled={isPending}
        >
          {isPending ? "Deleting…" : "Yes, delete"}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────

type SheetMode =
  | { type: "create" }
  | { type: "edit"; supplier: Supplier }
  | { type: "delete"; supplier: Supplier }
  | null;

export function SupplierManagement() {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 350);
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20,
  });
  const [sheetMode, setSheetMode] = useState<SheetMode>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const { data, isLoading, isError } = useSuppliers(
    pagination.pageIndex + 1,
    pagination.pageSize,
    debouncedSearch || undefined,
  );

  const createMutation = useCreateSupplier();
  const deleteMutation = useDeleteSupplier();
  // updateMutation is created per-row in the sheet
  const editSupplier =
    sheetMode?.type === "edit" ? sheetMode.supplier : null;
  const updateMutation = useUpdateSupplier(editSupplier?.id ?? 0);

  function closeSheet() {
    setSheetMode(null);
    createMutation.reset();
    updateMutation.reset();
    deleteMutation.reset();
  }

  function handleCreate(name: string) {
    createMutation.mutate(
      { name },
      {
        onSuccess: () => {
          setSuccessMessage(`Supplier "${name}" created.`);
          closeSheet();
        },
      },
    );
  }

  function handleUpdate(name: string) {
    if (!editSupplier) return;
    updateMutation.mutate(
      { name },
      {
        onSuccess: () => {
          setSuccessMessage(`Supplier updated to "${name}".`);
          closeSheet();
        },
      },
    );
  }

  function handleDelete() {
    if (sheetMode?.type !== "delete") return;
    const { supplier } = sheetMode;
    deleteMutation.mutate(supplier.id, {
      onSuccess: (result) => {
        setSuccessMessage(result.message);
        closeSheet();
      },
    });
  }

  const columns: ColumnDef<Supplier>[] = useMemo(
    () => [
      {
        accessorKey: "name",
        header: "Supplier name",
        cell: ({ row }) => (
          <span className="font-medium">{row.original.name}</span>
        ),
      },
      {
        accessorKey: "_count.inventoryBatches",
        header: "Batches",
        cell: ({ row }) => (
          <Badge variant={row.original._count.inventoryBatches > 0 ? "default" : "outline"}>
            {row.original._count.inventoryBatches}
          </Badge>
        ),
      },
      {
        accessorKey: "createdAt",
        header: "Created",
        cell: ({ row }) =>
          new Date(row.original.createdAt).toLocaleDateString("en-IN", {
            day: "2-digit",
            month: "short",
            year: "numeric",
          }),
      },
      {
        id: "actions",
        header: "",
        cell: ({ row }) => (
          <div className="flex items-center gap-1 justify-end">
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              aria-label={`Edit ${row.original.name}`}
              onClick={(e) => {
                e.stopPropagation();
                setSuccessMessage(null);
                setSheetMode({ type: "edit", supplier: row.original });
              }}
            >
              <Pencil size={13} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-destructive hover:text-destructive"
              aria-label={`Delete ${row.original.name}`}
              onClick={(e) => {
                e.stopPropagation();
                setSuccessMessage(null);
                setSheetMode({ type: "delete", supplier: row.original });
              }}
            >
              <Trash2 size={13} />
            </Button>
          </div>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold">Suppliers</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage medicine suppliers used in inventory batches.
          </p>
        </div>
        <Button
          size="sm"
          className="gap-1.5"
          onClick={() => {
            setSuccessMessage(null);
            setSheetMode({ type: "create" });
          }}
        >
          <Plus size={14} /> Add supplier
        </Button>
      </div>

      {/* Success toast */}
      {successMessage && (
        <div className="rounded-md bg-emerald-50 dark:bg-emerald-950 border border-emerald-200 dark:border-emerald-800 px-4 py-2.5 text-sm text-emerald-700 dark:text-emerald-400 flex items-center justify-between">
          {successMessage}
          <button
            onClick={() => setSuccessMessage(null)}
            className="text-xs ml-4 hover:underline"
            aria-label="Dismiss"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Search */}
      <div className="flex items-center gap-2 border rounded-lg px-3 py-2 max-w-sm bg-background">
        <Search size={14} className="text-muted-foreground" />
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPagination((p) => ({ ...p, pageIndex: 0 }));
          }}
          placeholder="Search by name…"
          className="outline-none text-sm w-full bg-transparent"
          aria-label="Search suppliers"
        />
      </div>

      {/* Error state */}
      {isError && (
        <Card className="border-destructive/30">
          <CardContent className="py-8 flex flex-col items-center gap-2 text-center">
            <Building2 size={24} className="text-muted-foreground" />
            <p className="text-sm font-medium">Could not load suppliers</p>
            <p className="text-xs text-muted-foreground">
              Make sure the backend is running and you are logged in as STAFF or ADMIN.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Empty state */}
      {!isLoading && !isError && data?.data.length === 0 && (
        <Card className="border-dashed">
          <CardContent className="py-12 flex flex-col items-center gap-3 text-center">
            <Building2 size={28} className="text-muted-foreground" />
            <div>
              <p className="text-sm font-medium">
                {debouncedSearch ? `No suppliers match "${debouncedSearch}"` : "No suppliers yet"}
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                {debouncedSearch
                  ? "Try a different search term."
                  : "Add your first supplier to get started."}
              </p>
            </div>
            {!debouncedSearch && (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5 mt-1"
                onClick={() => setSheetMode({ type: "create" })}
              >
                <Plus size={13} /> Add supplier
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {/* Data table */}
      {!isError && (data?.data.length ?? 0) > 0 && (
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

      {/* Loading skeleton when no data yet */}
      {isLoading && !data && (
        <div className="space-y-2">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="h-10 bg-muted rounded animate-pulse" />
          ))}
        </div>
      )}

      {/* Side sheet for create / edit / delete */}
      <Sheet open={sheetMode !== null} onOpenChange={(open) => !open && closeSheet()}>
        <SheetContent>
          {sheetMode?.type === "create" && (
            <>
              <SheetHeader>
                <SheetTitle>Add supplier</SheetTitle>
                <SheetDescription>
                  Enter a unique supplier name. This supplier can then be assigned to inventory batches.
                </SheetDescription>
              </SheetHeader>
              <div className="mt-6">
                <SupplierForm
                  isPending={createMutation.isPending}
                  isError={createMutation.isError}
                  error={createMutation.error}
                  onSubmit={handleCreate}
                  onCancel={closeSheet}
                  submitLabel="Create supplier"
                />
              </div>
            </>
          )}

          {sheetMode?.type === "edit" && (
            <>
              <SheetHeader>
                <SheetTitle>Edit supplier</SheetTitle>
                <SheetDescription>
                  Update the supplier name. The name must remain unique.
                </SheetDescription>
              </SheetHeader>
              <div className="mt-6">
                <SupplierForm
                  initial={sheetMode.supplier.name}
                  isPending={updateMutation.isPending}
                  isError={updateMutation.isError}
                  error={updateMutation.error}
                  onSubmit={handleUpdate}
                  onCancel={closeSheet}
                  submitLabel="Save changes"
                />
                <div className="mt-6 pt-4 border-t space-y-1">
                  <p className="text-xs text-muted-foreground">
                    Created: {new Date(sheetMode.supplier.createdAt).toLocaleDateString()}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Linked batches: {sheetMode.supplier._count.inventoryBatches}
                  </p>
                </div>
              </div>
            </>
          )}

          {sheetMode?.type === "delete" && (
            <>
              <SheetHeader>
                <SheetTitle>Delete supplier</SheetTitle>
                <SheetDescription>
                  Review the impact before deleting this supplier.
                </SheetDescription>
              </SheetHeader>
              <div className="mt-6">
                <DeleteConfirm
                  supplier={sheetMode.supplier}
                  isPending={deleteMutation.isPending}
                  isError={deleteMutation.isError}
                  error={deleteMutation.error}
                  onConfirm={handleDelete}
                  onCancel={closeSheet}
                />

                {/* Supplier details for context */}
                <Card className="mt-6">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm">{sheetMode.supplier.name}</CardTitle>
                    <CardDescription className="text-xs">
                      ID #{sheetMode.supplier.id} · Created{" "}
                      {new Date(sheetMode.supplier.createdAt).toLocaleDateString()}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <p className="text-xs text-muted-foreground">
                      {sheetMode.supplier._count.inventoryBatches} linked inventory batch
                      {sheetMode.supplier._count.inventoryBatches !== 1 ? "es" : ""}
                    </p>
                  </CardContent>
                </Card>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
