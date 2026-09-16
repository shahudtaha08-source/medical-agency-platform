"use client";

import { useMemo, useState } from "react";
import { Search, Pill, SearchX, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PaginationState } from "@tanstack/react-table";
import { DataTable } from "@/components/data-table/data-table";
import { useDebounce } from "@/hooks/use-debounce";
import { useCustomerCatalog } from "@/hooks/use-shop-catalog";
import { getCustomerCatalogColumns } from "./columns";
import { CustomerMedicineDetailDrawer } from "./customer-medicine-detail-drawer";
import type { CustomerCatalogItem } from "@/types/shop-catalog";

/**
 * Customer medicine browsing — backed EXCLUSIVELY by GET /api/catalog
 * (the customer-facing Shop Catalog). This page never calls /api/medicines
 * (Master Catalog, staff/admin surface), so Master MRP and internal
 * inventory data can never reach the customer UI.
 */
export default function CustomerMedicinesPage() {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 350);
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 20 });
  const [selectedItem, setSelectedItem] = useState<CustomerCatalogItem | null>(null);

  const queryParams = useMemo(
    () => ({
      page: pagination.pageIndex + 1,
      pageSize: pagination.pageSize,
      search: debouncedSearch || undefined,
    }),
    [pagination, debouncedSearch],
  );

  const { data, isLoading, isFetching, isError } = useCustomerCatalog(queryParams);
  const columns = useMemo(() => getCustomerCatalogColumns((item) => setSelectedItem(item)), []);

  const resetToFirstPage = () => setPagination((p) => ({ ...p, pageIndex: 0 }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Medicine Catalog</h1>
        <p className="text-sm text-muted-foreground mt-1">
          {data
            ? `${data.meta.total.toLocaleString("en-IN")} medicines available`
            : "Browse the shop catalog"}
        </p>
      </div>

      {/* Search — same UX as before, now targeting the shop catalog */}
      <div className="flex flex-wrap gap-3 items-center">
        <div className="flex items-center gap-2 border rounded-md px-3 py-2 flex-1 min-w-[220px] bg-background">
          <Search size={14} className="text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              resetToFirstPage();
            }}
            placeholder="Search by medicine name…"
            className="outline-none text-sm w-full bg-transparent"
          />
        </div>
      </div>

      {isError ? (
        /* Customer-friendly error only — never render raw error messages here:
           backend failures (connection, Prisma, table names) must not leak
           technical detail to customers. */
        <div className="rounded-xl border border-dashed p-16 flex flex-col items-center justify-center text-center">
          <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center mb-4">
            <RefreshCw size={20} className="text-muted-foreground" />
          </div>
          <h3 className="font-semibold mb-1">We couldn&apos;t load the catalog</h3>
          <p className="text-sm text-muted-foreground max-w-sm mb-4">
            Something went wrong on our side. Please try again in a few moments.
          </p>
          <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
            Try again
          </Button>
        </div>
      ) : debouncedSearch && (data?.meta.total ?? 0) === 0 && !isLoading ? (
        /* Search matched nothing — distinct from the catalog itself being empty */
        <div className="rounded-xl border border-dashed p-16 flex flex-col items-center justify-center text-center">
          <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center mb-4">
            <SearchX size={20} className="text-muted-foreground" />
          </div>
          <h3 className="font-semibold mb-1">No matches for “{debouncedSearch}”</h3>
          <p className="text-sm text-muted-foreground max-w-sm mb-4">
            Try a shorter name or a different spelling.
          </p>
          <Button variant="outline" size="sm" onClick={() => setSearch("")}>
            Clear search
          </Button>
        </div>
      ) : !debouncedSearch && (data?.meta.total ?? 0) === 0 && !isLoading ? (
        /* The shop catalog itself is empty — shop framing, no internal counts
           or dataset references. */
        <div className="rounded-xl border border-dashed p-16 flex flex-col items-center justify-center text-center">
          <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center mb-4">
            <Pill size={20} className="text-muted-foreground" />
          </div>
          <h3 className="font-semibold mb-1">No medicines available yet</h3>
          <p className="text-sm text-muted-foreground max-w-sm">
            Our shop catalog is being set up. Please check back soon.
          </p>
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={data?.data ?? []}
          isLoading={isLoading || isFetching}
          manualPagination
          pageCount={data?.meta.totalPages ?? 0}
          pagination={pagination}
          onPaginationChange={setPagination}
          onRowClick={(item) => setSelectedItem(item)}
        />
      )}

      <CustomerMedicineDetailDrawer
        item={selectedItem}
        onOpenChange={(open) => !open && setSelectedItem(null)}
      />
    </div>
  );
}
