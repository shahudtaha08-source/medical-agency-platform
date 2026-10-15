"use client";

import { useState } from "react";
import { RotateCcw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Compact filter bar shared by the Phase 5.11 financial registers.
 *
 * Pure UI: it collects RAW string drafts and hands them to `onApply`. Each
 * register maps the raw values into its typed query (numbers/options/date
 * strings) and the empty-string convention means "no filter". `onReset`
 * clears the drafts AND the applied filters in the parent.
 */
export interface RegisterFilterField {
  key: string;
  label: string;
  placeholder?: string;
  type?: "text" | "number" | "date" | "select";
  options?: Array<{ value: string; label: string }>;
}

interface RegisterFilterBarProps {
  fields: RegisterFilterField[];
  /** Descriptive label shown while at least one filter is applied. */
  filteredLabel: string;
  onApply: (values: Record<string, string>) => void;
  onReset: () => void;
}

export function RegisterFilterBar({
  fields,
  filteredLabel,
  onApply,
  onReset,
}: RegisterFilterBarProps) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const hasFilters = Object.values(draft).some((v) => v.trim().length > 0);

  const setValue = (key: string, value: string) =>
    setDraft((prev) => ({ ...prev, [key]: value }));

  const handleApply = () => onApply({ ...draft });
  const handleReset = () => {
    setDraft({});
    onReset();
  };

  return (
    <form
      className="flex flex-wrap items-end gap-2 rounded-xl border bg-card p-3"
      onSubmit={(e) => {
        e.preventDefault();
        handleApply();
      }}
      role="search"
      aria-label={filteredLabel}
    >
      {fields.map((field) => (
        <div key={field.key} className="min-w-40 flex-1 basis-40">
          <Label htmlFor={`register-filter-${field.key}`} className="mb-1 block text-xs font-medium text-muted-foreground">
            {field.label}
          </Label>
          {field.type === "select" ? (
            <select
              id={`register-filter-${field.key}`}
              aria-label={field.label}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
              value={draft[field.key] ?? ""}
              onChange={(e) => setValue(field.key, e.target.value)}
            >
              <option value="">All</option>
              {(field.options ?? []).map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          ) : (
            <Input
              id={`register-filter-${field.key}`}
              type={field.type ?? "text"}
              placeholder={field.placeholder}
              value={draft[field.key] ?? ""}
              onChange={(e) => setValue(field.key, e.target.value)}
            />
          )}
        </div>
      ))}

      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="outline">
          <Search size={14} /> Filter
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={!hasFilters} onClick={handleReset}>
          <RotateCcw size={14} /> Reset
        </Button>
      </div>
    </form>
  );
}