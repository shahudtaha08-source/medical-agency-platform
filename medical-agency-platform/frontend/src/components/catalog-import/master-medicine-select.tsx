"use client";

import { useState } from "react";
import { Check, Search, X } from "lucide-react";
import { useDebounce } from "@/hooks/use-debounce";
import { useMedicines } from "@/hooks/use-medicines";

/** A Master Medicine explicitly selected by the reviewer (from the real API). */
export interface MasterMedicineSelection {
  id: number;
  name: string;
  manufacturerName: string;
  packSizeRaw: string;
}

/**
 * Real Master Medicine search/select control for UNMATCHED catalog-import
 * rows.
 *
 * Every result comes from the existing GET /api/medicines hook (the same
 * debounced picker pattern used by Shop Catalog management). There is NO fake,
 * hardcoded or mocked medicine/manufacturer data anywhere in here — the master
 * catalog API is the only source of truth.
 */
export function MasterMedicineSelect({
  value,
  onChange,
}: {
  value: MasterMedicineSelection | null;
  onChange: (selection: MasterMedicineSelection | null) => void;
}) {
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebounce(query, 350);
  const { data, isFetching } = useMedicines({
    page: 1,
    pageSize: 8,
    search: debouncedQuery || undefined,
  });
  const results = data?.data ?? [];

  if (value) {
    return (
      <div className="rounded-md border px-3 py-2.5 bg-muted/40 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Check size={14} className="text-emerald-600 shrink-0" />
            <span className="text-sm font-medium break-words">{value.name}</span>
          </div>
          <div className="text-xs text-muted-foreground break-words">
            {value.manufacturerName} · {value.packSizeRaw} · Master #{value.id}
          </div>
        </div>
        <button
          type="button"
          onClick={() => onChange(null)}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
        >
          <X size={13} /> Change
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 border rounded-md px-3 py-2 bg-background">
        <Search size={14} className="text-muted-foreground shrink-0" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search the Master Catalog by name…"
          className="outline-none text-sm w-full bg-transparent"
        />
      </div>
      <div className="space-y-1 max-h-64 overflow-auto">
        {isFetching && <p className="text-xs text-muted-foreground">Searching…</p>}
        {!isFetching && debouncedQuery && results.length === 0 && (
          <p className="text-xs text-muted-foreground">No Master Medicines matched.</p>
        )}
        {!debouncedQuery && !isFetching && (
          <p className="text-xs text-muted-foreground">
            Type at least a few letters to search the Master Catalog.
          </p>
        )}
        {results.map((m) => (
          <button
            key={m.id}
            type="button"
            className="w-full text-left border rounded-md px-3 py-2 hover:bg-accent transition-colors"
            onClick={() =>
              onChange({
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
    </div>
  );
}