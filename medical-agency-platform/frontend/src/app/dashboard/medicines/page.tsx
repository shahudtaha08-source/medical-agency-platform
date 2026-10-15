"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import type { PaginationState } from "@tanstack/react-table";
import { Input } from "@/components/ui/input";
import { DataTable } from "@/components/data-table/data-table";
import { useDebounce } from "@/hooks/use-debounce";
import { useMedicineFilters, useMedicines } from "@/hooks/use-medicines";
import { getMedicineColumns } from "./columns";
import { MedicineDetailDrawer } from "./medicine-detail-drawer";
import type { Medicine } from "@/types/medicine";

export default function MedicinesPage() {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 350);
  const [manufacturerId, setManufacturerId] = useState<string>("");
  const [packForm, setPackForm] = useState<string>("");
  const [composition, setComposition] = useState("");
  const debouncedComposition = useDebounce(composition, 350);
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 20 });
  const [selectedMedicineId, setSelectedMedicineId] = useState<number | null>(null);

  const { data: filters } = useMedicineFilters();

  const queryParams = useMemo(
    () => ({
      page: pagination.pageIndex + 1,
      pageSize: pagination.pageSize,
      search: debouncedSearch || undefined,
      manufacturerId: manufacturerId ? Number(manufacturerId) : undefined,
      packForm: packForm || undefined,
      composition: debouncedComposition || undefined,
    }),
    [pagination, debouncedSearch, manufacturerId, packForm, debouncedComposition],
  );

  const { data, isLoading, isFetching, isError, error } = useMedicines(queryParams);

  const columns = useMemo(() => getMedicineColumns((medicine: Medicine) => setSelectedMedicineId(medicine.id)), []);

  const resetToFirstPage = () => setPagination((p) => ({ ...p, pageIndex: 0 }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Medicines</h1>
        <p className="text-sm text-muted-foreground mt-1">
          {data ? `${data.meta.total.toLocaleString("en-IN")} medicines in catalog` : "Master catalog"}
        </p>
      </div>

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

        <select
          value={manufacturerId}
          onChange={(e) => {
            setManufacturerId(e.target.value);
            resetToFirstPage();
          }}
          className="border rounded-md px-3 py-2 text-sm bg-background"
        >
          <option value="">All manufacturers</option>
          {filters?.manufacturers.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>

        <select
          value={packForm}
          onChange={(e) => {
            setPackForm(e.target.value);
            resetToFirstPage();
          }}
          className="border rounded-md px-3 py-2 text-sm bg-background"
        >
          <option value="">All forms</option>
          {filters?.packForms.map((form) => (
            <option key={form} value={form}>
              {form}
            </option>
          ))}
        </select>

        <Input
          value={composition}
          onChange={(e) => {
            setComposition(e.target.value);
            resetToFirstPage();
          }}
          placeholder="Search composition…"
          className="w-48"
        />
      </div>

      {isError ? (
        <div className="rounded-md border border-destructive/30 bg-destructive/5 p-6 text-sm text-destructive">
          Couldn&apos;t load medicines: {error instanceof Error ? error.message : "Unknown error"}.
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
          onRowClick={(medicine) => setSelectedMedicineId(medicine.id)}
        />
      )}

      <MedicineDetailDrawer
        medicineId={selectedMedicineId}
        onOpenChange={(open) => !open && setSelectedMedicineId(null)}
      />
    </div>
  );
}
