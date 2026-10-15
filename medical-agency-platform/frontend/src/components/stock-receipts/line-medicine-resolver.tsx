"use client";

import { useState } from "react";
import { Check, Search, X } from "lucide-react";
import { useDebounce } from "@/hooks/use-debounce";
import { useLineMedicines } from "@/hooks/use-stock-receipts";
import { matchLabel, matchVariant } from "@/components/stock-receipts/receipt-format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { LineMedicineSuggestion, ReceiptItem } from "@/types/stock-receipt";

/**
 * Resolve one bill line to a Master Medicine.
 *
 * Two things are shown on purpose:
 *
 *   1. The MATCH ENGINE'S SHORTLIST, for the name the OCR actually read. The
 *      engine is the same conservative matcher the catalog import uses, so its
 *      "these are all plausible" answer is a genuine aid — but it is a
 *      suggestion, never an auto-selection. A reviewer must click one.
 *   2. A CATALOGUE SEARCH over all 253k medicines, for the case where the
 *      shortlist is wrong or empty. Nothing here can create a medicine either;
 *      a bill that refers to something not in the catalogue cannot be received.
 *
 * `onConfirm` is the ONLY way a line's medicine is set from this screen.
 */

export interface LineMedicineResolverProps {
  item: ReceiptItem;
  /** Currently chosen medicine, if any. */
  selected: LineMedicineSuggestion | null;
  onConfirm: (medicineId: number) => void;
  disabled?: boolean;
  isPending?: boolean;
}

export function LineMedicineResolver({
  item,
  selected,
  onConfirm,
  disabled = false,
  isPending = false,
}: LineMedicineResolverProps) {
  const [query, setQuery] = useState("");
  const debounced = useDebounce(query, 350);
  const { data, isFetching } = useLineMedicines(item.id, debounced);

  const suggested = data?.suggested ?? [];
  const results = data?.results ?? [];

  // A shortlist entry the reviewer already picked is filtered out of the search
  // results so the same medicine is not offered twice.
  const seen = new Set<number>([...suggested, ...(selected ? [selected] : [])].map((s) => s.medicineId));
  const freshResults = results.filter((r) => !seen.has(r.medicineId));

  return (
    <div className="space-y-3">
      {selected ? (
        <div className="rounded-md border px-3 py-2.5 bg-muted/40 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-medium truncate">{selected.name}</p>
            <p className="text-xs text-muted-foreground truncate">
              {selected.manufacturerName || "—"} · Master Medicine #{selected.medicineId}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Badge variant="success">Confirmed</Badge>
            {!disabled && (
              <Button variant="ghost" size="sm" onClick={() => setQuery("")}>
                Change
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {item.extractedProductName
              ? `The bill reads “${item.extractedProductName}”. Pick the matching Master Medicine.`
              : "No product name could be read for this line. Search the catalogue below."}
          </p>

          {suggested.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">
                Suggested from the bill — confirm the right one
              </p>
              <div className="space-y-1 max-h-56 overflow-auto">
                {suggested.map((s) => (
                  <button
                    key={s.medicineId}
                    type="button"
                    disabled={disabled || isPending}
                    onClick={() => onConfirm(s.medicineId)}
                    className="w-full text-left border rounded-md px-3 py-2 hover:bg-accent transition-colors disabled:opacity-50"
                  >
                    <div className="text-sm font-medium">{s.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {s.manufacturerName || "—"} · #{s.medicineId}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {suggested.length === 0 && item.extractedProductName && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              No confident match. Search the catalogue below and choose the medicine by hand.
            </p>
          )}

          <div className="space-y-1">
            <div className="flex items-center gap-2 border rounded-md px-3 py-2 bg-background">
              <Search size={14} className="text-muted-foreground shrink-0" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                disabled={disabled}
                placeholder="Search the Master Catalogue by name…"
                className="outline-none text-sm w-full bg-transparent disabled:opacity-50"
              />
              {isFetching && <span className="text-xs text-muted-foreground">Searching…</span>}
            </div>
            <div className="space-y-1 max-h-56 overflow-auto">
              {!debounced && (
                <p className="text-xs text-muted-foreground">
                  Type at least a few letters to search the Master Catalogue.
                </p>
              )}
              {debounced && !isFetching && freshResults.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  No Master Medicines matched “{debounced}”. This bill line cannot be received
                  until the medicine exists in the catalogue.
                </p>
              )}
              {freshResults.map((m) => (
                <button
                  key={m.medicineId}
                  type="button"
                  disabled={disabled || isPending}
                  onClick={() => onConfirm(m.medicineId)}
                  className="w-full text-left border rounded-md px-3 py-2 hover:bg-accent transition-colors disabled:opacity-50"
                >
                  <div className="text-sm font-medium">{m.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {m.manufacturerName || "—"} · {m.packSizeRaw}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="flex items-center gap-2">
        <Badge variant={matchVariant(item.matchStatus)}>{matchLabel(item.matchStatus)}</Badge>
        {item.matchReason && (
          <span className="text-xs text-muted-foreground">{item.matchReason}</span>
        )}
      </div>
    </div>
  );
}

/** A small "confirmed" marker used in the collapsed table row. */
export function MatchedMedicinePill({
  item,
  onClear,
}: {
  item: ReceiptItem;
  onClear?: () => void;
}) {
  if (item.medicineId == null) {
    return <span className="text-xs text-muted-foreground">Not chosen</span>;
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs">
      <Check size={12} className="text-emerald-600" />
      {item.productName ?? `Master #${item.medicineId}`}
      {onClear && (
        <button
          type="button"
          onClick={onClear}
          className="ml-1 text-muted-foreground hover:text-foreground"
          aria-label="Clear the chosen medicine"
        >
          <X size={12} />
        </button>
      )}
    </span>
  );
}
